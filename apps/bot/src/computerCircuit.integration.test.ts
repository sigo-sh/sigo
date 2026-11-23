// 云电脑熔断（SIGLA-2202，ADR-0255 §8）：当日云电脑总花费达平台日预算 → cron 整键写 KV `computerCircuit`；`BotComputer` 每次调用前
// 现读，熔断时不起新机、`computer__*` 回 `computer_unavailable`，已在跑的命令跑完；托管聊天不受影响。读失败 / 形状不对 fail-closed，
// 缺键（cron 还没判过）放行；运营手写熔断标记同样 ≤ 60 s 生效（下一次调用就读到）。装配见 tests/testing/computerHarness.ts。
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeApiKey } from "@sigla/model-access/testing";

import {
  call,
  chat,
  CIRCUIT_OWNER,
  computerState,
  createBot,
  exec,
  execParts,
  installSecret,
  latestRun,
  OWNER,
  registerComputerHooks,
} from "../tests/testing/computerHarness";
import { runComputerBudgetCheck } from "./platform/computerCircuit";
import type { AnalyticsSqlPort } from "./platform/redline";

registerComputerHooks(CIRCUIT_OWNER);

const CIRCUIT_KEY = "computerCircuit";

function fakeServer() {
  return env.SERVER as unknown as {
    setStarterGrantsAvailable(userId: string, available: boolean): Promise<void>;
  };
}

/** cron 写的熔断标记（形状同 `BudgetCircuitStateSchema`）。 */
async function setCircuit(paused: boolean): Promise<void> {
  await env.BOT_CONFIG.put(
    CIRCUIT_KEY,
    JSON.stringify({
      v: 1,
      paused,
      day: new Date().toISOString().slice(0, 10),
      spentUsd: paused ? "31" : "1",
      budgetUsd: "30",
      checkedAt: new Date().toISOString(),
    }),
  );
}

beforeAll(async () => {
  await installSecret(env.HOSTED_DEEPSEEK_API_KEY, fakeApiKey("deepseek", "ok"));
});

beforeEach(async () => {
  await fakeServer().setStarterGrantsAvailable(OWNER.userId, false);
  await env.BOT_CONFIG.delete(CIRCUIT_KEY);
  await env.BOT_CONFIG.delete("computer");
});

afterEach(async () => {
  await env.BOT_CONFIG.delete(CIRCUIT_KEY);
  await env.BOT_CONFIG.delete("computer");
});

describe("熔断闸：computer__* 不起新机", () => {
  it("熔断 → exec 回 computer_unavailable、不起机、不跑命令；Run 照常完成", async () => {
    await setCircuit(true);
    const botId = await createBot();
    const { thread, reply } = await chat(botId, exec({ command: "echo hi" }));

    expect(execParts(thread)).toMatchObject([{ output: { error: "computer_unavailable" } }]);
    expect(await computerState()).toMatchObject({ boots: 0, execs: [] });
    expect(reply).not.toBe("");
    const { run } = await latestRun(botId);
    expect(run).toMatchObject({ status: "succeeded" });
  });

  it("托管聊天不受影响：熔断期间托管所有者照常回复，只有云电脑工具回不可用", async () => {
    await setCircuit(true);
    expect((await call("/model-access", { method: "PUT", body: { mode: "hosted" } })).status).toBe(
      200,
    );
    const botId = await createBot();
    const { thread, reply } = await chat(botId, exec({ command: "echo hi" }));

    expect(execParts(thread)).toMatchObject([{ output: { error: "computer_unavailable" } }]);
    expect(reply).not.toBe("");
    const { run } = await latestRun(botId);
    expect(run).toMatchObject({ status: "succeeded", modelAccess: "hosted" });
    // 回到 BYOK，别的用例（harness 的凭证）照旧
    await call("/model-access", { method: "PUT", body: { mode: "byok" } });
  });

  it("缺键（cron 还没判过）→ 放行，照常起机", async () => {
    await env.BOT_CONFIG.delete(CIRCUIT_KEY);
    const botId = await createBot();
    const { thread } = await chat(botId, exec({ command: "echo hi" }));

    expect(execParts(thread)).toMatchObject([{ output: { exitCode: 0 } }]);
    expect((await computerState()).boots).toBe(1);
  });

  it("读失败 / 形状不对 → fail-closed：不起新机", async () => {
    await env.BOT_CONFIG.put(CIRCUIT_KEY, "{not json");
    const brokenBot = await createBot();
    expect(execParts((await chat(brokenBot, exec({ command: "echo hi" }))).thread)).toMatchObject([
      { output: { error: "computer_unavailable" } },
    ]);

    await env.BOT_CONFIG.put(CIRCUIT_KEY, JSON.stringify({ v: 1 }));
    const wrongShapeBot = await createBot();
    expect(
      execParts((await chat(wrongShapeBot, exec({ command: "echo hi" }))).thread),
    ).toMatchObject([{ output: { error: "computer_unavailable" } }]);
    expect(await computerState()).toMatchObject({ boots: 0, execs: [] });
  });

  it("运营手写熔断 → 下一次调用即生效；删掉标记 → 下一次调用照常（机器还在跑就复用）", async () => {
    const firstBot = await createBot();
    expect(execParts((await chat(firstBot, exec({ command: "echo first" }))).thread)).toMatchObject(
      [{ output: { exitCode: 0 } }],
    );
    expect((await computerState()).boots).toBe(1);

    await setCircuit(true);
    const blockedBot = await createBot();
    expect(
      execParts((await chat(blockedBot, exec({ command: "echo second" }))).thread),
    ).toMatchObject([{ output: { error: "computer_unavailable" } }]);
    expect((await computerState()).execs.map((record) => record.command)).toEqual(["echo first"]);

    await env.BOT_CONFIG.delete(CIRCUIT_KEY);
    const resumedBot = await createBot();
    expect(
      execParts((await chat(resumedBot, exec({ command: "echo third" }))).thread),
    ).toMatchObject([{ output: { exitCode: 0 } }]);
    expect((await computerState()).boots).toBe(1);
    expect((await computerState()).execs.map((record) => record.command)).toEqual([
      "echo first",
      "echo third",
    ]);
  });
});

/** Analytics SQL 替身：回给定的当日云电脑花费（micro-USD；null = 当日没有数据点）；记下查询。 */
function fakeSql(spentMicroUsd: number | null) {
  const queries: string[] = [];
  const sql: AnalyticsSqlPort = {
    query: async <T extends Record<string, unknown>>(request: { query: string }) => {
      queries.push(request.query);
      return { data: [{ spent_micro_usd: spentMicroUsd }] as unknown as T[] };
    },
  };
  return { sql, queries };
}

function feishu() {
  const texts: string[] = [];
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { content: { text: string } };
    texts.push(body.content.text);
    return Response.json({ code: 0, msg: "success" });
  });
  return { texts, fetcher: fetcher as unknown as typeof fetch };
}

async function circuitState(): Promise<Record<string, unknown> | null> {
  return env.BOT_CONFIG.get(CIRCUIT_KEY, "json");
}

describe("聚合 cron：当日云电脑总花费对平台日预算", () => {
  const NOV_4 = new Date("2026-11-04T10:05:00.000Z");
  const NOV_5 = new Date("2026-11-05T00:05:00.000Z");

  function check(spentMicroUsd: number | null, now: Date, alerts = feishu()) {
    const { sql, queries } = fakeSql(spentMicroUsd);
    const run = runComputerBudgetCheck({
      sql,
      dataset: "sigla_bot_testnet",
      kv: env.BOT_CONFIG,
      webhook: { url: "https://open.feishu.cn/open-apis/bot/v2/hook/x" },
      env: "testnet",
      now: () => now,
      fetcher: alerts.fetcher,
    });
    return { run, queries, alerts };
  }

  it("只聚合当日 computer_spend；缺省预算 $30：花费到 $30 即置位并投飞书，状态带判定依据", async () => {
    const { run, queries, alerts } = check(30_000_000, NOV_4);
    expect(await run).toMatchObject({ state: { paused: true }, changed: true, alerted: true });
    expect(queries[0]).toContain("FROM events.analyticsEngine.sigla_bot_testnet");
    expect(queries[0]).toContain("blob1 = 'computer_spend'");
    expect(queries[0]).toContain("timestamp >= TODAY()");
    expect(await circuitState()).toEqual({
      v: 1,
      paused: true,
      day: "2026-11-04",
      spentUsd: "30",
      budgetUsd: "30",
      checkedAt: NOV_4.toISOString(),
      notifiedPaused: true,
    });
    expect(alerts.texts).toEqual([expect.stringContaining("云电脑熔断")]);
  });

  it("没到预算 → 不置位、不告警；没有数据点当 0", async () => {
    expect(await check(29_999_999, NOV_4).run).toMatchObject({ alerted: false });
    expect(await circuitState()).toMatchObject({ paused: false, spentUsd: "29.999999" });
    expect(await check(null, NOV_4).run).toMatchObject({ alerted: false });
    expect(await circuitState()).toMatchObject({ paused: false, spentUsd: "0" });
  });

  it("次日（新一天的花费从 0 起）→ 解除并投飞书；状态不变不重复告警", async () => {
    await check(31_000_000, NOV_4).run;
    expect(await check(32_000_000, NOV_4).run).toMatchObject({
      state: { paused: true },
      changed: false,
      alerted: false,
    });
    const nextDay = check(0, NOV_5);
    expect(await nextDay.run).toMatchObject({
      state: { paused: false },
      changed: true,
      alerted: true,
    });
    expect(await circuitState()).toMatchObject({ paused: false, day: "2026-11-05" });
    expect(nextDay.alerts.texts).toEqual([expect.stringContaining("解除")]);
  });

  it("预算调高（KV computer.dailyBudgetUsd）→ 下一次判定即解除", async () => {
    await check(31_000_000, NOV_4).run;
    expect(await circuitState()).toMatchObject({ paused: true });
    await env.BOT_CONFIG.put("computer", JSON.stringify({ v: 1, dailyBudgetUsd: "45" }));
    expect(await check(31_000_000, NOV_4).run).toMatchObject({
      state: { paused: false },
      changed: true,
    });
    expect(await circuitState()).toMatchObject({ paused: false, budgetUsd: "45" });
  });

  it("预算设 0 = 只关云电脑的开关（托管不受影响）", async () => {
    await env.BOT_CONFIG.put("computer", JSON.stringify({ v: 1, dailyBudgetUsd: "0" }));
    expect(await check(null, NOV_4).run).toMatchObject({ state: { paused: true } });
  });

  it("预算读失败（computer 不是 JSON）→ 抛错、不拿缺省 $30 顶替、不碰熔断标记", async () => {
    await setCircuit(false);
    const before = await circuitState();
    await env.BOT_CONFIG.put("computer", "{not json");
    await expect(check(31_000_000, NOV_4).run).rejects.toThrow();
    expect(await circuitState()).toEqual(before);
  });

  it("翻转告警投递失败 → 熔断照常写入；下一次判定重投，投出后不再重复", async () => {
    const down = {
      texts: [] as string[],
      fetcher: (async () => new Response("bad gateway", { status: 502 })) as typeof fetch,
    };
    expect(await check(31_000_000, NOV_4, down).run).toMatchObject({
      state: { paused: true, notifiedPaused: false },
      alerted: false,
    });
    expect(await circuitState()).toMatchObject({ paused: true });

    const retry = check(31_000_000, NOV_4);
    expect(await retry.run).toMatchObject({ changed: false, alerted: true });
    expect(retry.alerts.texts).toEqual([expect.stringContaining("云电脑熔断")]);

    const quiet = check(31_000_000, NOV_4);
    expect(await quiet.run).toMatchObject({ alerted: false });
    expect(quiet.alerts.texts).toEqual([]);
  });

  it("查询失败 → 抛错、不碰熔断标记（保留上一次判定）", async () => {
    await setCircuit(true);
    const before = await circuitState();
    const sql: AnalyticsSqlPort = {
      query: async () => {
        throw new Error("analytics down");
      },
    };
    await expect(
      runComputerBudgetCheck({
        sql,
        dataset: "sigla_bot_testnet",
        kv: env.BOT_CONFIG,
        webhook: undefined,
        env: "testnet",
        now: () => NOV_4,
      }),
    ).rejects.toThrow("analytics down");
    expect(await circuitState()).toEqual(before);
  });
});
