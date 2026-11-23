import { describe, expect, it } from "vitest";

import type { AwaitingApprovalOutput, ExecutedWithinPolicyOutput } from "@sigla/bot/server";
import { readTradingUsage, type HlModifyResult } from "@sigla/trade-execution/server";
import { DELEGATE_ADDRESS } from "@sigla/trade-execution/testing";

import { setup, waitFor } from "../../../tests/testing/write/hlWriteHarness";

// 主缝（SIGLA-1837）：同下单 / 撤单的装配（真 schema / 仓储 / 委托签名口 / 审批服务），HL 换成内存替身（挂单簿 + 实测语义的
// `batchModify`：oid 换新、原单不在回 `Cannot modify…`、post-only 被拒时原单已撤），见 `__fixtures__/hlWriteHarness.ts`。

const NOW = new Date("2026-10-31T00:10:00.000Z");

const resultOf = (answered: unknown) =>
  (answered as { approval: { result: HlModifyResult } }).approval.result;

describe("HlModifyPipeline", () => {
  it("两笔一个 batchModify、一张审批；批准前被吃掉的那笔不发、记 not_open；新单 oid 换新、沿用原 cloid", async () => {
    const t = await setup();
    const cloid = `0x${"cd".repeat(16)}`;
    const kept = t.hl.rest("BTC", "0.002", { limitPx: "90000", cloid });
    const filled = t.hl.rest("BTC", "0.002", { limitPx: "91000" });
    const { modifies, approvals } = t.instance();
    const outcome = await modifies.request(
      {
        orders: [
          { oid: filled, limitPx: "90500" },
          { cloid, limitPx: "89000" },
        ],
      },
      t.userContext(),
    );
    const output = outcome.output as AwaitingApprovalOutput;
    expect(output).toMatchObject({
      status: "awaiting_approval",
      // 改后的单 0.002 × 89000 = $178 > 单笔上限 $100：卡上标注（每笔确认档不另挡）
      reasonCodes: ["per_trade_confirmation", "exceeds_order_notional"],
      intent: {
        action: "modify",
        targets: [
          { oid: kept, kind: "limit", cloid, to: { limitPx: "89000" } },
          { oid: filled, kind: "limit", to: { limitPx: "90500" } },
        ],
      },
      preview: { rows: [{ oid: kept, limitPx: "89000", size: "0.002" }, { oid: filled }] },
    });
    Object.assign(t.hl.book.get(filled)!, { status: "filled", sz: "0" });
    const result = resultOf(await approvals.answer(t.bot.botId, output.approvalId, true, "mobile"));
    expect(t.hl.modified).toHaveLength(1);
    expect(t.hl.modified[0]!.account.address.toLowerCase()).toBe(DELEGATE_ADDRESS);
    expect(t.hl.modified[0]!.modifies).toEqual([
      {
        oid: kept,
        order: {
          a: 0,
          b: true,
          p: "89000",
          s: "0.002",
          r: false,
          t: { limit: { tif: "Gtc" } },
          c: cloid,
        },
      },
    ]);
    const newOid = result.ok ? result.targets[0]!.newOid : null;
    expect(result).toMatchObject({
      ok: true,
      targets: [
        { oid: kept, status: "modified" },
        { oid: filled, status: "not_open", hlStatus: "filled" },
      ],
    });
    expect(newOid).not.toBe(kept);
    expect(t.hl.book.get(newOid!)).toMatchObject({ status: "open", limitPx: "89000", cloid });
  });

  it("新价会立即成交（买 ≥ mark）→ price_would_cross，不建审批", async () => {
    const t = await setup();
    const oid = t.hl.rest("BTC", "0.002");
    const { modifies } = t.instance();
    const outcome = await modifies.request(
      { orders: [{ oid, limitPx: "100500" }] },
      t.userContext(),
    );
    expect(outcome).toMatchObject({ ok: false, output: { error: "price_would_cross" } });
  });

  it("有盘口时按最优卖价判越价：低于 mark 但够到卖一也拒", async () => {
    const t = await setup();
    t.hl.book1 = { bids: [{ px: "99000", sz: "1" }], asks: [{ px: "99500", sz: "1" }] };
    const oid = t.hl.rest("BTC", "0.002");
    const { modifies } = t.instance();
    expect(
      await modifies.request({ orders: [{ oid, limitPx: "99600" }] }, t.userContext()),
    ).toMatchObject({ ok: false, output: { error: "price_would_cross" } });
    expect(
      (await modifies.request({ orders: [{ oid, limitPx: "99400" }] }, t.userContext())).ok,
    ).toBe(true);
  });

  it("trailing 不能改 → order_not_modifiable", async () => {
    const t = await setup();
    const oid = t.hl.rest("BTC", "0.002", {
      side: "sell",
      orderType: "Trailing Stop Market",
      reduceOnly: true,
    });
    const { modifies } = t.instance();
    expect(
      await modifies.request({ orders: [{ oid, triggerPx: "95000" }] }, t.userContext()),
    ).toMatchObject({ ok: false, output: { error: "order_not_modifiable" } });
  });

  it("批准前价格跌穿新买价 → price_moved，不发", async () => {
    const t = await setup();
    const oid = t.hl.rest("BTC", "0.002");
    const { modifies, approvals } = t.instance();
    const { approvalId } = (
      await modifies.request({ orders: [{ oid, limitPx: "95000" }] }, t.userContext())
    ).output as AwaitingApprovalOutput;
    t.hl.mark = "94000";
    const answered = await approvals.answer(t.bot.botId, approvalId, true, "mobile");
    expect(resultOf(answered)).toMatchObject({ ok: false, error: "price_moved" });
    expect(t.hl.modified).toHaveLength(0);
  });

  it("HL 撤了原单、新单被 post-only 拒（实测）→ rejected_cancelled，并在给模型的话里点明原单没了", async () => {
    const t = await setup();
    const oid = t.hl.rest("BTC", "0.002");
    t.hl.nextModify = "cross";
    const { modifies, approvals } = t.instance();
    const { approvalId } = (
      await modifies.request({ orders: [{ oid, limitPx: "95000" }] }, t.userContext())
    ).output as AwaitingApprovalOutput;
    const result = resultOf(await approvals.answer(t.bot.botId, approvalId, true, "mobile"));
    expect(result).toMatchObject({ ok: true, targets: [{ oid, status: "rejected_cancelled" }] });
    expect(result.message).toContain("cancelled the original order");
  });

  it("结果未知：按派生 cloid 在挂单里找到新单 → modified，不重发", async () => {
    const t = await setup();
    const oid = t.hl.rest("BTC", "0.002");
    t.hl.nextModify = "unknown";
    const { modifies, approvals } = t.instance();
    const { approvalId } = (
      await modifies.request({ orders: [{ oid, size: "0.003" }] }, t.userContext())
    ).output as AwaitingApprovalOutput;
    const result = resultOf(await approvals.answer(t.bot.botId, approvalId, true, "mobile"));
    expect(result).toMatchObject({ ok: true, targets: [{ oid, status: "modified" }] });
    expect(t.hl.modified).toHaveLength(1);
  });

  it("提交后被驱逐：新实例按账本 + cloid 回读收口，永不重发", async () => {
    const t = await setup();
    const oid = t.hl.rest("BTC", "0.002");
    t.hl.nextModify = "hang";
    const first = t.instance();
    const { approvalId } = (
      await first.modifies.request({ orders: [{ oid, limitPx: "95000" }] }, t.userContext())
    ).output as AwaitingApprovalOutput;
    void first.approvals.answer(t.bot.botId, approvalId, true, "mobile");
    await waitFor(() => t.hl.modified.length === 1);
    const second = t.instance();
    await second.approvals.recoverInterrupted();
    const approval = t.d.repos.approvals.get(approvalId)!;
    expect(approval.result).toMatchObject({ ok: true, targets: [{ oid, status: "modified" }] });
    expect(t.hl.modified).toHaveLength(1);
  });

  it("闸内自动档：只改价不加量当场执行；加量计入当日 notional", async () => {
    const t = await setup();
    t.autoMode();
    const oid = t.hl.rest("BTC", "0.0005", { limitPx: "90000" });
    const { modifies } = t.instance();
    const priceOnly = await modifies.request(
      { orders: [{ oid, limitPx: "89000" }] },
      t.userContext(),
    );
    expect((priceOnly.output as ExecutedWithinPolicyOutput).status).toBe("executed_within_policy");
    expect(readTradingUsage(t.d.repos.executions, "testnet", NOW)).toMatchObject({
      dailyNotionalUsd: "0",
      dailyActions: 1,
    });
    const next = [...t.hl.book.entries()].find(([, order]) => order.status === "open")![0];
    await modifies.request({ orders: [{ oid: next, size: "0.001" }] }, t.userContext("call_2"));
    // 0.001 × 89000 − 0.0005 × 89000 = 44.50
    expect(readTradingUsage(t.d.repos.executions, "testnet", NOW).dailyNotionalUsd).toBe("44.5");
  });
});
