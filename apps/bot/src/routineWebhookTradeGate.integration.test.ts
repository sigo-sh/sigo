// webhook 交易闸（SIGLA-2445，ADR-0305 §6）：webhook 来件唤起的 Run 在 ADR-0218 §5 四条件之后再过三条确定性校验（方向 / 标的 / 信号价
// 偏离），一致即在 Routine 预算内自动下单；任一不过转审批卡（5 min 过期）并写明理由。webhook Routine 的「允许自动下单」打开 / 调高只认
// 手机会话。只断言外部可观察行为：HTTP 结果、审批行（状态 / 理由码 / 期限）、执行账本、Routine 视图里的预算已用。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type Approval, type Run } from "@sigla/bot/server";
import { fakeApiKey } from "@sigla/model-access/testing";
import type { BotPushIntent } from "@sigla/notifications/contract";
import { type RoutineView } from "@sigla/routines/server";
import {
  VENUE_WRITE_APPROVAL_TTL_MS,
  type AttestedAgentAuthorization,
  type TradingPolicyView,
} from "@sigla/trade-execution/server";
import { signAgentApprovalForTest } from "@sigla/trade-execution/testing";

import { callExecution, setRoutineAutoTrade } from "../tests/testing/execution";
import { callAs, installKek, ownerStubOf, type TestAccount } from "../tests/testing/ownerAccount";
import type { BotOwner } from "./owner/BotOwner";
import { createOwnerStores } from "./owner/ownerStores";

const USER_ID = "45454545-4545-4454-8454-454545454545";
/** anvil #6：本文件独占的 master 钱包（与别的测试文件共用钱包会在 HL 替身名册里互相顶掉 agent）。 */
const MASTER_PRIVATE_KEY = "0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e";
const WEB: TestAccount = { token: "Tg".repeat(21) + "T", userId: USER_ID };
const PHONE: TestAccount = { token: "Tm".repeat(21) + "T", userId: USER_ID };
const WEBHOOK = { type: "webhook", v: 1 } as const;
/** HL 替身的 BTC mark = 81726（`fakeHyperliquid.ts`）。 */
const BUY_BTC = { coin: "BTC", side: "buy", notionalUsd: "50", orderType: "market" };

function ownerStub() {
  return ownerStubOf(WEB) as unknown as DurableObjectStub<BotOwner>;
}

async function activateTrading(): Promise<void> {
  const issued = await callExecution(PHONE, "/delegations/hl/requests", { method: "POST" });
  if (issued.status === 409) return;
  const { request } = await issued.json<{ request: AttestedAgentAuthorization }>();
  const submitted = await callExecution(
    PHONE,
    `/delegations/requests/${request.request.requestId}/submit`,
    {
      method: "POST",
      body: await signAgentApprovalForTest(MASTER_PRIVATE_KEY, request.request),
    },
  );
  expect(submitted.status).toBe(200);
}

async function autoMode(): Promise<void> {
  const { policy } = await (
    await callExecution(PHONE, "/trading-policy")
  ).json<TradingPolicyView>();
  const saved = await callExecution(PHONE, "/trading-policy", {
    method: "PUT",
    body: { policy: { ...policy, mode: "auto" } },
  });
  expect(saved.status).toBe(200);
}

async function createBot(): Promise<string> {
  const created = await callAs(WEB, "/bots", { method: "POST", body: { name: "Signals" } });
  expect(created.status).toBe(201);
  return (await created.json<{ bot: { botId: string } }>()).bot.botId;
}

/** 建一条 webhook Routine（task 驱动模型替身下 `order`），可选在手机上开自动下单。 */
async function webhookRoutine(
  botId: string,
  order: Record<string, string>,
  budgetUsd: string | null,
): Promise<RoutineView> {
  const created = await callAs(WEB, `/bots/${botId}/routines`, {
    method: "POST",
    body: {
      name: "TV alert",
      task: `[tool:hl__place_order@${JSON.stringify(order)}] placed`,
      trigger: WEBHOOK,
    },
  });
  expect(created.status).toBe(201);
  const { routine } = await created.json<{ routine: RoutineView }>();
  if (budgetUsd === null) return routine;
  expect((await setRoutineAutoTrade(PHONE, routine.routineId, budgetUsd)).status).toBe(200);
  return routineDetail(botId, routine.routineId);
}

async function deliver(botId: string, routineId: string, body: string): Promise<void> {
  const generated = await callAs(WEB, `/bots/${botId}/routines/${routineId}/webhook`, {
    method: "POST",
  });
  expect(generated.status).toBe(201);
  const { url } = await generated.json<{ url: string }>();
  const accepted = await exports.default.fetch(new Request(url, { method: "POST", body }));
  expect(accepted.status).toBe(202);
  await runDurableObjectAlarm(ownerStub());
}

async function settledRun(routineId: string): Promise<Run> {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const [run] = await runInDurableObject(ownerStub(), (_i, state) =>
      createOwnerStores(state.storage).runs.listByRoutine(routineId, 20),
    );
    if (run && run.status !== "running") return run;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("routine run did not settle");
}

async function approvalsOf(botId: string): Promise<Approval[]> {
  return runInDurableObject(ownerStub(), (_i, state) =>
    state.storage.sql
      .exec<{ id: string }>("SELECT approval_id AS id FROM bot_approvals WHERE bot_id = ?", botId)
      .toArray()
      .map(({ id }) => createOwnerStores(state.storage).approvals.get(id)!),
  );
}

/**
 * 策略放行、已执行的交易写（投影；执行账本在交易执行环境，SIG-88）。删 bot 时投影随 bot 级联删，按用例清零。
 */
async function executionCount(): Promise<number> {
  return runInDurableObject(
    ownerStub(),
    (_i, state) =>
      state.storage.sql
        .exec<{ n: number }>(
          "SELECT count(*) AS n FROM bot_approvals WHERE kind = 'venue_write' AND decided_by = 'policy' AND status = 'executed'",
        )
        .one().n,
  );
}

/** 某 Run 的推送意图（server 替身收到的，SIGLA-2446）：结局推送与审批推送都挂在该 Run 的输入消息上。 */
async function pushesOfRun(run: Run): Promise<BotPushIntent[]> {
  const server = env.SERVER as unknown as { pushedIntents(): Promise<BotPushIntent[]> };
  return (await server.pushedIntents()).filter(
    (intent) => intent.thread?.messageId === run.firstMessageId,
  );
}

async function untilPushed(run: Run): Promise<BotPushIntent[]> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const found = await pushesOfRun(run);
    // 找到后再等一拍：确认收尾时没有再补推别的
    if (found.length > 0) {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return pushesOfRun(run);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return [];
}

async function routineDetail(botId: string, routineId: string): Promise<RoutineView> {
  const detail = await callAs(WEB, `/bots/${botId}/routines/${routineId}`);
  expect(detail.status).toBe(200);
  return (await detail.json<{ routine: RoutineView }>()).routine;
}

beforeAll(async () => {
  await installKek();
});

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  const credential = await callAs(WEB, "/credentials", {
    method: "POST",
    body: { provider: "deepseek", apiKey: fakeApiKey("deepseek", "ok") },
  });
  expect([201, 409]).toContain(credential.status);
});

afterEach(async () => {
  const { bots } = await (await callAs(WEB, "/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await callAs(WEB, `/bots/${bot.botId}`, { method: "DELETE" });
});

describe("webhook 交易闸（ADR-0305 §6）", () => {
  it("纯信号来件 + 自动下单 + 方向 / 标的 / 偏离一致 ⇒ 自动执行并扣预算", async () => {
    await activateTrading();
    await autoMode();
    const botId = await createBot();
    const routine = await webhookRoutine(botId, BUY_BTC, "200");

    await deliver(
      botId,
      routine.routineId,
      '{"id":"tv-1","ticker":"BINANCE:BTCUSDT.P","action":"buy","price":"81700"}',
    );
    const run = await settledRun(routine.routineId);

    expect(run.status).toBe("succeeded");
    const approvals = await approvalsOf(botId);
    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toMatchObject({
      sourceRunId: run.runId,
      decidedBy: "policy",
      status: "executed",
      reasonCodes: [],
    });
    expect(await executionCount()).toBe(1);
    expect((await routineDetail(botId, routine.routineId)).autoTrade).toMatchObject({
      budgetUsd: "200",
      // $50 按 BTC szDecimals 截断后的提交 notional
      spentUsd: "49.85",
    });
    // Run 结束推结局（SIGLA-2446）：单挂上了 = executed，定位到来件卡
    expect((await untilPushed(run)).map((intent) => intent.template)).toEqual([
      { key: "routine_webhook", outcome: "executed" },
    ]);
  });

  it.each([
    {
      name: "方向与信号相反",
      body: '{"ticker":"BTCUSDT","action":"sell"}',
      reason: "webhook_action_mismatch",
    },
    {
      name: "标的对不上",
      body: '{"ticker":"BINANCE:ETHUSDT.P","action":"buy"}',
      reason: "webhook_ticker_mismatch",
    },
    {
      name: "信号价偏离 mark 超价格保护",
      body: '{"ticker":"BTC","action":"buy","price":"50000"}',
      reason: "webhook_price_deviation",
    },
    { name: "没有 action", body: '{"ticker":"BTC"}', reason: "webhook_action_missing" },
  ])("$name ⇒ 出审批卡（理由 $reason、5 min 过期），不自动执行", async ({ body, reason }) => {
    await activateTrading();
    await autoMode();
    const botId = await createBot();
    const routine = await webhookRoutine(botId, BUY_BTC, "200");

    await deliver(botId, routine.routineId, body);
    const run = await settledRun(routine.routineId);

    expect(run.status).toBe("succeeded");
    const [approval, ...rest] = await approvalsOf(botId);
    expect(rest).toEqual([]);
    expect(approval).toMatchObject({ status: "pending", sourceRunId: run.runId });
    expect(approval?.reasonCodes).toEqual([reason]);
    expect(approval!.deadline - Date.parse(approval!.createdAt)).toBe(
      VENUE_WRITE_APPROVAL_TTL_MS.webhook,
    );
    expect(await executionCount()).toBe(0);
    expect((await routineDetail(botId, routine.routineId)).autoTrade).toMatchObject({
      spentUsd: "0",
    });
    // 审批优先（SIGLA-2446）：当场推 routine_approval，本 Run 不再推结局
    expect((await untilPushed(run)).map((intent) => intent.template.key)).toEqual([
      "routine_approval",
    ]);
  });

  it("Routine 没开自动下单：一致的信号也转审批（routine_not_opted_in），卡同样 5 min 过期", async () => {
    await activateTrading();
    await autoMode();
    const botId = await createBot();
    const routine = await webhookRoutine(botId, BUY_BTC, null);

    await deliver(botId, routine.routineId, '{"ticker":"BTC","action":"buy"}');
    const run = await settledRun(routine.routineId);

    const [approval] = await approvalsOf(botId);
    expect(approval).toMatchObject({ status: "pending", sourceRunId: run.runId });
    expect(approval?.reasonCodes).toEqual(["routine_not_opted_in"]);
    expect(approval!.deadline - Date.parse(approval!.createdAt)).toBe(
      VENUE_WRITE_APPROVAL_TTL_MS.webhook,
    );
  });
});

describe("webhook Routine 的「允许自动下单」只在手机放宽（ADR-0305 §6）", () => {
  it("web 打开被拒 403 PHONE_REQUIRED；手机打开成功；web 调低 / 关闭成功、调高被拒", async () => {
    const botId = await createBot();
    const routine = await webhookRoutine(botId, BUY_BTC, null);
    const { routineId } = routine;

    const webOpen = await setRoutineAutoTrade(WEB, routineId, "200");
    expect(webOpen.status).toBe(403);
    expect(await webOpen.json()).toMatchObject({ error: "PHONE_REQUIRED" });
    expect((await routineDetail(botId, routineId)).autoTrade).toBeNull();

    expect((await setRoutineAutoTrade(PHONE, routineId, "200")).status).toBe(200);
    expect((await setRoutineAutoTrade(WEB, routineId, "500")).status).toBe(403);

    expect((await setRoutineAutoTrade(WEB, routineId, "100")).status).toBe(200);
    expect((await routineDetail(botId, routineId)).autoTrade).toMatchObject({ budgetUsd: "100" });

    expect((await setRoutineAutoTrade(WEB, routineId, null)).status).toBe(200);
    expect((await routineDetail(botId, routineId)).autoTrade).toBeNull();
  });

  it("非 webhook Routine 同样：开与调高只在手机（SIG-91 起所有 Routine 一视同仁）", async () => {
    const botId = await createBot();
    const created = await callAs(WEB, `/bots/${botId}/routines`, {
      method: "POST",
      body: {
        name: "Daily",
        task: "report",
        trigger: { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: "UTC" },
      },
    });
    const { routine } = await created.json<{ routine: RoutineView }>();
    expect((await setRoutineAutoTrade(WEB, routine.routineId, "200")).status).toBe(403);
    expect((await setRoutineAutoTrade(PHONE, routine.routineId, "200")).status).toBe(200);
  });
});
