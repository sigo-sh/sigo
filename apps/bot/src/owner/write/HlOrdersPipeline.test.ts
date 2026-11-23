import { describe, expect, it } from "vitest";

import type { AwaitingApprovalOutput, ExecutedWithinPolicyOutput } from "@sigla/bot/server";
import { hlCloidOf, readTradingUsage, type HlOrdersResult } from "@sigla/trade-execution/server";
import { DELEGATE_ADDRESS, FAKE_MASTER_ADDRESS } from "@sigla/trade-execution/testing";

import { setup, waitFor } from "../../../tests/testing/write/hlWriteHarness";

// 主缝（SIGLA-2209，ADR-0260 §3）：同 `HlOrderPipeline.integration.test.ts`——真 schema / 仓储 / 委托签名口 / 审批服务，只把 HL 换成
// 内存替身（`__fixtures__/hlWriteHarness.ts`）。

const BTC = { coin: "btc", side: "buy", size: "0.001", orderType: "limit", limitPx: "99000" };
const ETH = {
  coin: "ETH",
  side: "sell",
  size: "0.02",
  orderType: "limit",
  limitPx: "3010",
  tif: "Alo",
};
const TWO = { orders: [BTC, ETH] };

async function requested(t: Awaited<ReturnType<typeof setup>>, input: unknown = TWO) {
  t.hl.ethListed = true;
  const instance = t.instance();
  const outcome = await instance.batches.request(input, t.userContext());
  return { ...instance, outcome };
}

describe("HlOrdersPipeline", () => {
  it("整批一个意图、一张审批：逐笔报价 + 合计 notional，不碰签名、不发单", async () => {
    const t = await setup();
    const { outcome } = await requested(t);
    expect(outcome.ok).toBe(true);
    const output = outcome.output as AwaitingApprovalOutput;
    expect(output).toMatchObject({
      status: "awaiting_approval",
      kind: "venue_write",
      reasonCodes: ["per_trade_confirmation"],
      intent: {
        venue: "hl",
        network: "testnet",
        account: FAKE_MASTER_ADDRESS,
        action: "order",
        marketType: "perp",
        orders: [
          {
            coin: "BTC",
            side: "buy",
            size: "0.001",
            limitPx: "99000",
            tif: "Gtc",
            reduceOnly: false,
          },
          {
            coin: "ETH",
            side: "sell",
            size: "0.02",
            limitPx: "3010",
            tif: "Alo",
            reduceOnly: false,
          },
        ],
      },
      preview: {
        orders: [
          { price: "99000", size: "0.001", notionalUsd: "99.00" },
          { price: "3010", size: "0.02", notionalUsd: "60.20" },
        ],
        totalNotionalUsd: "159.20",
      },
    });
    expect(t.hl.batches).toHaveLength(0);
    expect(t.d.repos.executions.listByApproval(output.approvalId)).toEqual([]);
  });

  it("入参不成立一律 invalid_input、不建审批：混 perp/spot、只有 1 笔、带 tp、超过 KV 笔数上限", async () => {
    const t = await setup();
    t.hl.ethListed = true;
    const { batches } = t.instance();
    const context = t.userContext();
    const spot = { coin: "PURR", marketType: "spot", side: "buy", size: "4", orderType: "market" };
    for (const input of [
      { orders: [BTC, spot] },
      { orders: [BTC] },
      { orders: [BTC, { ...ETH, tp: { triggerPx: "2000" } }] },
    ])
      expect(await batches.request(input, context)).toMatchObject({
        ok: false,
        output: { error: "invalid_input" },
      });
    t.setMaxOrders(2);
    expect(await batches.request({ orders: [BTC, ETH, BTC] }, context)).toMatchObject({
      ok: false,
      output: { error: "invalid_input", message: expect.stringContaining("2 to 2 orders") },
    });
    expect(t.d.repos.approvals.listUnresolved(t.bot.botId)).toHaveLength(0);
  });

  it("批准 → 一个 order action（grouping na、cloid = approvalId + 序号）→ 部分成功：逐笔回执、账本每笔一行", async () => {
    const t = await setup();
    const { outcome, approvals } = await requested(t);
    const { approvalId } = outcome.output as AwaitingApprovalOutput;
    t.hl.nextBatch = ["rest", "reject"];
    const answered = await approvals.answer(t.bot.botId, approvalId, true, "mobile");
    expect(answered).toMatchObject({ ok: true, approval: { status: "executed" } });

    const cloids = [await hlCloidOf(approvalId, 0), await hlCloidOf(approvalId, 1)];
    expect(t.hl.batches).toHaveLength(1);
    expect(t.hl.batches[0]).toMatchObject({
      network: "testnet",
      orders: [
        { asset: 0, cloid: cloids[0], leg: { isBuy: true, px: "99000", sz: "0.001" } },
        { asset: 1, cloid: cloids[1], leg: { isBuy: false, px: "3010", sz: "0.02" } },
      ],
    });
    expect(t.hl.batches[0]!.account.address.toLowerCase()).toBe(DELEGATE_ADDRESS);
    const result = (answered as { approval: { result: HlOrdersResult } }).approval.result;
    expect(result).toMatchObject({
      ok: true,
      orders: [
        { ok: true, status: "resting", cloid: cloids[0] },
        { ok: false, error: "post_only_would_match", cloid: cloids[1] },
      ],
      quote: { totalNotionalUsd: "159.20" },
    });
    expect(result.message).toContain("1 of 2 orders went through; 1 rejected");
    expect(
      t.d.repos.executions.listByApproval(approvalId).map((row) => [row.leg, row.status]),
    ).toEqual([
      [0, "settled"],
      [1, "settled"],
    ]);
    // 用量按笔：2 个 action；被 HL 拒的那笔不计 notional
    expect(
      readTradingUsage(t.d.repos.executions, "testnet", new Date("2026-10-31T00:10:00.000Z")),
    ).toMatchObject({ dailyActions: 2, dailyNotionalUsd: "99" });
    expect(t.d.repos.audit.listByApproval(approvalId).map((event) => event.stage)).toEqual([
      "intent_created",
      "quoted",
      "gated",
      "approved",
      "requoted",
      "submitted",
      "settled",
    ]);
  });

  it("批准时整批重过闸：任一笔不过（ETH 卖单 mark 不利漂移超价格保护）→ 整批 failed、一笔都不发、账本无行", async () => {
    const t = await setup();
    const { outcome, approvals } = await requested(t);
    const { approvalId } = outcome.output as AwaitingApprovalOutput;
    // ETH 卖单：mark 3000 → 2800，相对确认卡不利漂移 6.67% > 5%
    t.hl.ethMark = "2800";
    const answered = await approvals.answer(t.bot.botId, approvalId, true, "mobile");
    expect(answered).toMatchObject({
      ok: true,
      approval: {
        status: "failed",
        result: { ok: false, error: "price_moved", orders: null },
      },
    });
    expect(t.hl.batches).toHaveLength(0);
    expect(t.d.repos.executions.listByApproval(approvalId)).toEqual([]);
  });

  it("整个 action 被 HL 拒（statuses 只回 1 条）：每笔落同一拒因，审批 failed", async () => {
    const t = await setup();
    const { outcome, approvals } = await requested(t);
    const { approvalId } = outcome.output as AwaitingApprovalOutput;
    t.hl.nextBatch = "action_rejected";
    const answered = await approvals.answer(t.bot.botId, approvalId, true, "mobile");
    const result = (answered as { approval: { status: string; result: HlOrdersResult } }).approval;
    expect(result.status).toBe("failed");
    expect(result.result).toMatchObject({
      ok: false,
      orders: [
        { ok: false, message: expect.stringContaining("different asset classes") },
        { ok: false, message: expect.stringContaining("different asset classes") },
      ],
    });
    expect(t.d.repos.executions.listByApproval(approvalId).map((row) => row.status)).toEqual([
      "settled",
      "settled",
    ]);
  });

  it("回执缺某一笔：只按 cloid 回读那一笔——查到即挂上、查不到即未知（unresolved），不重发", async () => {
    const t = await setup();
    const { outcome, approvals } = await requested(t);
    const { approvalId } = outcome.output as AwaitingApprovalOutput;
    t.hl.nextBatch = ["lost", "missing"];
    const answered = await approvals.answer(t.bot.botId, approvalId, true, "mobile");
    expect(answered).toMatchObject({
      ok: true,
      approval: {
        status: "executed",
        result: {
          ok: true,
          orders: [
            { ok: true, status: "resting" },
            { ok: false, error: "submission_unresolved" },
          ],
        },
      },
    });
    expect(t.d.repos.executions.listByApproval(approvalId).map((row) => row.status)).toEqual([
      "settled",
      "unresolved",
    ]);
    expect(t.hl.batches).toHaveLength(1);
  });

  it("全部未知且回读都查不到：审批 failed（submission_unresolved），不重发", async () => {
    const t = await setup();
    const { outcome, approvals } = await requested(t);
    const { approvalId } = outcome.output as AwaitingApprovalOutput;
    t.hl.nextBatch = ["missing", "missing"];
    expect(await approvals.answer(t.bot.botId, approvalId, true, "mobile")).toMatchObject({
      ok: true,
      approval: { status: "failed", result: { ok: false, error: "submission_unresolved" } },
    });
  });

  it("驱逐发生在提交之后：新实例逐笔按 cloid 回读收口，不重发", async () => {
    const t = await setup();
    const first = await requested(t);
    const { approvalId } = first.outcome.output as AwaitingApprovalOutput;
    t.hl.nextBatch = "hang";
    void first.approvals.answer(t.bot.botId, approvalId, true, "mobile");
    await waitFor(() => t.hl.batches.length === 1);

    const restarted = t.instance();
    expect(await restarted.approvals.recoverInterrupted()).toBe(1);
    expect(t.d.repos.approvals.get(approvalId)).toMatchObject({
      status: "executed",
      result: {
        ok: true,
        orders: [
          { ok: true, status: "resting" },
          { ok: true, status: "resting" },
        ],
      },
    });
    expect(t.hl.batches).toHaveLength(1);
    // 再收口一次：全部已结案，原样回
    expect(await t.instance().batches.recover(t.d.repos.approvals.get(approvalId)!)).toMatchObject({
      ok: true,
      result: { ok: true, quote: { totalNotionalUsd: "159.20" } },
    });
  });

  it("闸内自动档：整批额度内当场执行（executed_within_policy）；合计越过当日累计即转人审", async () => {
    const t = await setup();
    t.autoMode({ maxOrderNotionalUsd: "100", maxDailyNotionalUsd: "200" });
    t.hl.ethListed = true;
    const { batches } = t.instance();
    t.hl.nextBatch = ["fill", "rest"];
    const auto = await batches.request(TWO, t.userContext());
    expect(auto.output as ExecutedWithinPolicyOutput).toMatchObject({
      status: "executed_within_policy",
      approvalStatus: "executed",
    });
    // 已用 99（ETH 那笔挂上也计入 60.2）≈ 159.2，再来一批 159.2 > 200
    const second = await batches.request(
      { orders: [BTC, { ...ETH, limitPx: "3011" }] },
      t.userContext("call_2"),
    );
    expect(second.output).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: ["exceeds_daily_notional"],
    });
  });
});
