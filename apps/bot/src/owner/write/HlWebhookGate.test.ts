import { describe, expect, it } from "vitest";

import type { AwaitingApprovalOutput, ExecutedWithinPolicyOutput } from "@sigla/bot/server";
import type { WebhookSignal } from "@sigla/routines/server";
import { VENUE_WRITE_APPROVAL_TTL_MS } from "@sigla/trade-execution/server";

import { setup } from "../../../tests/testing/write/hlWriteHarness";

// webhook 交易闸接进写管线（SIGLA-2445，ADR-0305 §6）：webhook 来件唤起的 Run 在四条件之后再过三条信号校验；审批卡带来件上下文、5 min
// 过期；批准时现价重报、信号价偏离按此刻 mark 重算。HL 是内存替身（BTC mark 缺省 100000，见 `hlWriteHarness.ts`）。

const BUY_BTC = { coin: "BTC", side: "buy", notionalUsd: "50", orderType: "market" };
const NOW = "2026-10-31T00:10:00.000Z";

async function webhookSetup(budgetUsd: string | null, signal: WebhookSignal) {
  const t = await setup();
  t.autoMode();
  const { routine } = t.routineRun(budgetUsd);
  const run = t.d.repos.runs.start({
    botId: t.bot.botId,
    source: "routine",
    routineId: routine.routineId,
    modelSlot: "chat",
    modelAccess: "byok",
    provider: "deepseek",
    modelId: "fake",
    hits: null,
    firstMessageId: "m_webhook",
    delivery: {
      deliveryId: "dlv_1",
      receivedAt: "2026-10-31T00:09:48.000Z",
      signal,
      extras: {},
      notes: [],
      rest: "",
      restTruncated: false,
      test: false,
    },
  });
  return { t, run };
}

describe("HlWritePipeline · webhook 交易闸（SIGLA-2445）", () => {
  it("一致的信号 + 自动下单 ⇒ 闸内自动执行", async () => {
    const { t, run } = await webhookSetup("200", {
      ticker: "BINANCE:BTCUSDT.P",
      action: "buy",
      price: "99900",
    });
    const outcome = await t.placeFromRoutine(t.instance().pipeline, run.runId, BUY_BTC);
    expect(outcome.output as ExecutedWithinPolicyOutput).toMatchObject({
      status: "executed_within_policy",
      result: { ok: true },
    });
    expect(t.hl.placed).toHaveLength(1);
  });

  it("不一致 ⇒ 审批卡带来件上下文（Routine 名 / 收到时刻 / 信号快照 / 偏离）与理由，5 min 过期，进 inbox", async () => {
    const { t, run } = await webhookSetup("200", {
      ticker: "ETHUSDT",
      action: "sell",
      price: "90000",
      size: "3",
    });
    const output = (await t.placeFromRoutine(t.instance().pipeline, run.runId, BUY_BTC))
      .output as AwaitingApprovalOutput;
    expect(output).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: [
        "webhook_action_mismatch",
        "webhook_ticker_mismatch",
        "webhook_price_deviation",
      ],
      deadline: new Date(Date.parse(NOW) + VENUE_WRITE_APPROVAL_TTL_MS.webhook).toISOString(),
    });
    // 信号只带闸读的三项（`size` 闸不读、卡上不列）
    expect(output.webhook).toEqual({
      routineName: "DCA",
      deliveryId: "dlv_1",
      receivedAt: "2026-10-31T00:09:48.000Z",
      signal: { ticker: "ETHUSDT", action: "sell", price: "90000" },
      deviationPct: "10.00",
    });
    expect(t.hl.placed).toHaveLength(0);
    expect(t.routineApprovals.map((entry) => entry.reasons)).toEqual([output.reasonCodes]);
  });

  it("批准时现价重报、信号价偏离按此刻 mark 重算：人审过的照发，重算结论记进审计", async () => {
    // Routine 没开自动下单 ⇒ 出卡；建卡时信号价 96000 对 mark 100000 偏离 4%（在 5% 价格保护内）
    const { t, run } = await webhookSetup(null, { ticker: "BTC", action: "buy", price: "96000" });
    const { pipeline, approvals } = t.instance();
    const output = (await t.placeFromRoutine(pipeline, run.runId, BUY_BTC))
      .output as AwaitingApprovalOutput;
    expect(output.reasonCodes).toEqual(["routine_not_opted_in"]);
    expect(output.webhook?.deviationPct).toBe("4.00");

    // 批准前 mark 涨到 102000（相对卡上 mark 的漂移 2%，不拒）：偏离重算为 |96000 − 102000| / 102000 = 5.88% > 5%
    t.hl.mark = "102000";
    const answered = await approvals.answer(t.bot.botId, output.approvalId, true, "mobile");
    expect(answered).toMatchObject({ ok: true, approval: { status: "executed" } });
    const requoted = t.d.repos.audit
      .listByApproval(output.approvalId)
      .find((event) => event.stage === "requoted");
    expect(requoted?.detail).toMatchObject({
      verdict: "needs_approval",
      reasons: expect.arrayContaining(["webhook_price_deviation"]) as unknown,
      webhookDeviationPct: "5.88",
    });
    expect(t.hl.placed).toHaveLength(1);
  });

  it("不是 webhook 唤起的 Routine Run：卡上不带来件上下文、照 Routine 30 min 过期", async () => {
    const t = await setup();
    t.autoMode();
    const { run } = t.routineRun(null);
    const output = (await t.placeFromRoutine(t.instance().pipeline, run.runId, BUY_BTC))
      .output as AwaitingApprovalOutput;
    expect(output.webhook).toBeUndefined();
    expect(output.deadline).toBe(
      new Date(Date.parse(NOW) + VENUE_WRITE_APPROVAL_TTL_MS.routine).toISOString(),
    );
  });
});
