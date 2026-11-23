// 云电脑计量（SIGLA-2201，ADR-0255 §2 §3）：运行秒结算按区间 id 幂等扣平台额度；调用前查额度可用 > 0，否则
// `computer_allowance_exhausted`、命令不执行；在跑命令跑完再扣（允许透支）；托管所有者随后在下一次模型调用前停 Run，BYOK Run 照常继续；
// 用量页拿到今日运行秒。装配见 tests/testing/computerHarness.ts。

import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type ModelAccessView } from "@sigla/bot/server";
import {
  COMPUTER_STANDARD_1_USD_PER_SECOND,
  type ComputerUsageSettlement,
} from "@sigla/execution-target/server";
import { fakeApiKey } from "@sigla/model-access/testing";
import { safeBN } from "@sigla/shared-kernel/server";

import {
  call,
  chat,
  COMPUTER_ON,
  computerState,
  createBot,
  exec,
  execParts,
  fakeServer,
  installSecret,
  latestRun,
  METER_OWNER,
  OWNER,
  ownerStub,
  patchComputer,
  registerComputerHooks,
} from "../tests/testing/computerHarness";

registerComputerHooks(METER_OWNER);

function starterGrants() {
  return env.SERVER as unknown as {
    setStarterGrantsAvailable(userId: string, available: boolean): Promise<void>;
  };
}

async function modelAccess(): Promise<ModelAccessView> {
  const response = await call("/model-access");
  expect(response.status).toBe(200);
  return response.json<ModelAccessView>();
}

/** 当日每日额度桶（每用例清空后由首次用到时建）。 */
async function dailyBucket(): Promise<{ amountUsd: string; usedUsd: string }> {
  return runInDurableObject(ownerStub(), (_i, state) => {
    const [row] = state.storage.sql
      .exec<{ amount_usd: string; used_usd: string }>(
        "SELECT amount_usd, used_usd FROM bot_allowance_buckets WHERE kind = 'daily'",
      )
      .toArray();
    if (row === undefined) throw new Error("no daily bucket");
    return { amountUsd: row.amount_usd, usedUsd: row.used_usd };
  });
}

async function settlements(): Promise<{ run_seconds: string; sources: string }[]> {
  return runInDurableObject(ownerStub(), (_i, state) =>
    state.storage.sql
      .exec<{ run_seconds: string; sources: string }>(
        "SELECT run_seconds, sources FROM xt_computer_settlements ORDER BY ended_at",
      )
      .toArray(),
  );
}

/** 当日每日额度（micro-USD）：BYOK 也按它建桶（ADR-0255 §1）。 */
async function setDailyAllowance(microUsd: number): Promise<void> {
  await fakeServer().setEntitlement(OWNER.userId, {
    ...COMPUTER_ON,
    features: { ...COMPUTER_ON.features, "bot.platform_allowance_daily": microUsd },
  });
}

beforeAll(async () => {
  await installSecret(env.HOSTED_DEEPSEEK_API_KEY, fakeApiKey("deepseek", "ok"));
});

/** 清掉当日桶 / 领取 / 结算 / 权益快照，回到「今天还没花过」。 */
async function clearAllowance(): Promise<void> {
  await runInDurableObject(ownerStub(), (_i, state) => {
    state.storage.sql.exec("DELETE FROM bot_allowance_buckets");
    state.storage.sql.exec("DELETE FROM bot_allowance_claims");
    state.storage.sql.exec("DELETE FROM xt_computer_settlements");
    state.storage.sql.exec("DELETE FROM bot_entitlement_snapshot");
  });
}

beforeEach(async () => {
  await starterGrants().setStarterGrantsAvailable(OWNER.userId, false);
  await env.BOT_CONFIG.delete("hosted");
  // harness 的 beforeEach（先注册、先跑）重置云电脑时走 destroy()：上一例还开着的机器在这里收口，运行秒结算
  // 记进本所有者今天的桶。不清掉，本例一开局就带着上一例的花费——托管用例的额度只有几 micro-USD，负载下上一例
  // 跑得久（实测 0.1–0.9 s）就在首次模型调用前耗尽，聊天被拒、等不到回答（SIGLA-2321）
  await clearAllowance();
});

afterEach(async () => {
  // 回到 BYOK（harness 每例连好 deepseek 凭证）；先切再清——切换会读视图、惰性建当日桶
  await call("/model-access", { method: "PUT", body: { mode: "byok" } });
  await clearAllowance();
});

describe("结算：运行秒 × 单价扣平台额度，区间 id 幂等（ADR-0255 §2）", () => {
  it("同一个区间 id 重报不重扣；运行秒按 standard-1 单价折成花费", async () => {
    await modelAccess(); // 建当日桶
    const settlement: ComputerUsageSettlement = {
      settlementId: crypto.randomUUID(),
      runSeconds: "600",
      sources: ["user"],
      endedAt: new Date().toISOString(),
    };
    expect(await ownerStub().executionTarget().settleComputerUsage(settlement)).toBe(true);
    expect(await ownerStub().executionTarget().settleComputerUsage(settlement)).toBe(false);
    const expected = safeBN("600").times(COMPUTER_STANDARD_1_USD_PER_SECOND).toFixed();
    expect((await dailyBucket()).usedUsd).toBe(expected);
    expect(await settlements()).toEqual([{ run_seconds: "600", sources: '["user"]' }]);
  });

  it("聊天 Run 跑命令：命令结束即结算（区间从起机请求起、来源 user），用量页拿到今日运行秒", async () => {
    await patchComputer({ bootDelayMs: 300 });
    await chat(await createBot(), exec({ command: "true" }));
    const [row] = await settlements();
    expect(row).toMatchObject({ sources: '["user"]' });
    // 起机等了 300 ms：计费区间从启动请求发出起
    expect(safeBN(row!.run_seconds).gte("0.3")).toBe(true);
    expect(safeBN((await dailyBucket()).usedUsd).gt(0)).toBe(true);
    const { usage } = await modelAccess();
    expect(usage.computerRunSecondsToday).toBe(row!.run_seconds);
  });

  it("没有云电脑权益：用量页不给运行秒（null，那一行不显示）", async () => {
    await fakeServer().setEntitlement(OWNER.userId, {
      ...COMPUTER_ON,
      features: { "bot.platform_allowance_daily": 100000 },
    });
    await call("/me"); // 带会话的请求记下权益快照
    expect((await modelAccess()).usage.computerRunSecondsToday).toBeNull();
  });
});

describe("调用前查额度 + 允许透支一条命令（ADR-0255 §3）", () => {
  it("BYOK：第一条命令跑完再扣（透支成负），第二条回 computer_allowance_exhausted、不执行；Run 照常完成", async () => {
    // $0.000005：起机等 300 ms 的那条命令就扣穿（≥ 0.3 s × $0.00002056）
    await setDailyAllowance(5);
    await patchComputer({ bootDelayMs: 300 });
    const botId = await createBot();
    const { thread, reply } = await chat(
      botId,
      `${exec({ command: "echo first" })} ${exec({ command: "echo second" })}`,
    );

    const [first, second] = execParts(thread);
    expect(first).toMatchObject({ output: { exitCode: 0 } });
    expect(second).toMatchObject({ output: { error: "computer_allowance_exhausted" } });
    expect((await computerState()).execs.map((record) => record.command)).toEqual(["echo first"]);
    const bucket = await dailyBucket();
    expect(safeBN(bucket.usedUsd).gt(bucket.amountUsd)).toBe(true);

    expect(reply).not.toBe("");
    const { run } = await latestRun(botId);
    expect(run).toMatchObject({ status: "succeeded", modelAccess: "byok" });
    // 卡片数据：BYOK 也能拿到「耗尽」（云电脑场景的 Usage 卡）
    expect((await modelAccess()).usage).toMatchObject({ exhausted: true, usedRatio: "1" });
  });

  it("托管：额度耗尽时云电脑不执行，Run 在下一次模型调用前停下（allowance_exhausted）", async () => {
    // $0.000001：首次模型调用前可用 > 0 放行，调完即透支（同 modelAccess.integration），之后的云电脑调用被拒。先定额度再切方式：
    // 切换会读视图、惰性建当日桶，金额当日定格
    await setDailyAllowance(1);
    await call("/model-access", { method: "PUT", body: { mode: "hosted" } });
    const botId = await createBot();
    const { thread } = await chat(botId, exec({ command: "echo hi" }));

    expect(execParts(thread)).toMatchObject([
      { output: { error: "computer_allowance_exhausted" } },
    ]);
    expect(await computerState()).toMatchObject({ boots: 0, execs: [] });
    const { run } = await latestRun(botId);
    expect(run).toMatchObject({ status: "failed", failureReason: "allowance_exhausted" });
  });
});
