import { describe, expect, it } from "vitest";

import type { AwaitingApprovalOutput } from "@sigla/bot/server";
import type { HlPositionTpslResult } from "@sigla/trade-execution/server";

import { setup, waitFor } from "../../../tests/testing/write/hlWriteHarness";

// 主缝（SIGLA-1837）：同下单 / 撤单的装配，HL 换成内存替身（仓位 + 挂单簿 + `positionTpsl` 回 `waitingForTrigger`、
// `trailingStop` 回 oid，见 `__fixtures__/hlWriteHarness.ts`）。

const resultOf = (answered: unknown) =>
  (answered as { approval: { result: HlPositionTpslResult } }).approval.result;

/** 多仓 0.01 BTC（mark 100000）+ 现有整仓 TP / SL 各一 + 一张固定数量 TP（不该被换）。 */
async function longWithTpsl() {
  const t = await setup();
  t.hl.positions.set("BTC", "0.01");
  const oldTp = t.hl.rest("BTC", "0", {
    side: "sell",
    orderType: "Take Profit Market",
    triggerPx: "120000",
    reduceOnly: true,
    isPositionTpsl: true,
  });
  const oldSl = t.hl.rest("BTC", "0", {
    side: "sell",
    orderType: "Stop Market",
    triggerPx: "90000",
    reduceOnly: true,
    isPositionTpsl: true,
  });
  const fixedTp = t.hl.rest("BTC", "0.005", {
    side: "sell",
    orderType: "Take Profit Market",
    triggerPx: "130000",
    reduceOnly: true,
  });
  return { t, oldTp, oldSl, fixedTp };
}

describe("HlPositionTpslPipeline", () => {
  it("tp + trailing sl：先下新的（positionTpsl 腿 size 0 + trailing |仓位| 全量）再撤旧的整仓 TP/SL；固定数量单不动", async () => {
    const { t, oldTp, oldSl, fixedTp } = await longWithTpsl();
    const { positionTpsl, approvals } = t.instance();
    const outcome = await positionTpsl.request(
      {
        coin: "btc",
        tp: { triggerPx: "110000" },
        sl: { trailing: { pct: "2" }, activationPx: "105000" },
      },
      t.userContext(),
    );
    const output = outcome.output as AwaitingApprovalOutput;
    expect(output).toMatchObject({
      status: "awaiting_approval",
      intent: {
        action: "position_tpsl",
        coin: "BTC",
        side: "sell",
        tpTriggerPx: "110000",
        sl: { kind: "trailing", retracement: { kind: "pct", value: "2" }, activationPx: "105000" },
        replaces: [
          { oid: oldTp, slot: "tp" },
          { oid: oldSl, slot: "sl" },
        ],
      },
      preview: { positionSize: "0.01", tpTriggerPx: "110000", activationPx: "105000" },
    });
    const result = resultOf(await approvals.answer(t.bot.botId, output.approvalId, true, "mobile"));
    expect(t.hl.positionTpsls).toHaveLength(1);
    expect(t.hl.positionTpsls[0]!.legs).toMatchObject([
      {
        slot: "tp",
        isBuy: false,
        sz: "0",
        reduceOnly: true,
        type: { trigger: { triggerPx: "110000", tpsl: "tp" } },
      },
    ]);
    expect(t.hl.trailings[0]!.wire).toEqual({
      asset: 0,
      isBuy: false,
      sz: "0.01",
      reduceOnly: true,
      retracement: { pct: "2.0000%" },
      activationPx: "105000",
    });
    expect(t.hl.cancelled[0]!.cancels).toEqual([
      { asset: 0, oid: oldTp },
      { asset: 0, oid: oldSl },
    ]);
    expect(result).toMatchObject({
      ok: true,
      legs: [
        { slot: "tp", kind: "trigger", status: "placed" },
        { slot: "sl", kind: "trailing", status: "placed" },
      ],
      replaced: [
        { oid: oldTp, status: "cancelled" },
        { oid: oldSl, status: "cancelled" },
      ],
    });
    expect(result.ok && result.legs[0]!.oid).toEqual(expect.any(Number));
    expect(t.hl.book.get(fixedTp)?.status).toBe("open");
  });

  it("卡片之后才挂上的整仓 TP 批准时一并换掉（不与新 TP 并存）", async () => {
    const { t, oldTp } = await longWithTpsl();
    const { positionTpsl, approvals } = t.instance();
    const { approvalId } = (
      await positionTpsl.request({ coin: "BTC", tp: { triggerPx: "110000" } }, t.userContext())
    ).output as AwaitingApprovalOutput;
    const later = t.hl.rest("BTC", "0", {
      side: "sell",
      orderType: "Take Profit Market",
      triggerPx: "125000",
      reduceOnly: true,
      isPositionTpsl: true,
    });
    const result = resultOf(await approvals.answer(t.bot.botId, approvalId, true, "mobile"));
    expect(t.hl.cancelled[0]!.cancels.map((cancel) => cancel.oid)).toEqual([oldTp, later]);
    expect(result).toMatchObject({
      ok: true,
      replaced: [
        { oid: oldTp, status: "cancelled" },
        { oid: later, status: "cancelled" },
      ],
    });
  });

  it("trailing 被拒：只换 TP，旧 SL 保留（不留无止损窗口）", async () => {
    const { t, oldTp, oldSl } = await longWithTpsl();
    t.hl.nextTrailing = "rejected";
    const { positionTpsl, approvals } = t.instance();
    const { approvalId } = (
      await positionTpsl.request(
        { coin: "BTC", tp: { triggerPx: "110000" }, sl: { trailing: { px: "1500" } } },
        t.userContext(),
      )
    ).output as AwaitingApprovalOutput;
    const result = resultOf(await approvals.answer(t.bot.botId, approvalId, true, "mobile"));
    expect(result).toMatchObject({
      ok: true,
      legs: [
        { slot: "tp", status: "placed" },
        { slot: "sl", kind: "trailing", status: "rejected", hlMessage: "Order has zero size." },
      ],
      replaced: [
        { oid: oldTp, status: "cancelled" },
        { oid: oldSl, status: "kept" },
      ],
    });
    expect(t.hl.book.get(oldSl)?.status).toBe("open");
  });

  it("触发价在会立即成交一侧 / 激活价已越过 → price_would_cross；没有仓位 → no_position", async () => {
    const { t } = await longWithTpsl();
    const { positionTpsl } = t.instance();
    expect(
      await positionTpsl.request({ coin: "BTC", tp: { triggerPx: "99000" } }, t.userContext()),
    ).toMatchObject({ ok: false, output: { error: "price_would_cross" } });
    expect(
      await positionTpsl.request(
        { coin: "BTC", sl: { trailing: { pct: "2" }, activationPx: "99000" } },
        t.userContext(),
      ),
    ).toMatchObject({ ok: false, output: { error: "price_would_cross" } });
    expect(
      await positionTpsl.request({ coin: "ETH", sl: { triggerPx: "1" } }, t.userContext()),
    ).toMatchObject({ ok: false, output: { error: "unknown_instrument" } });
    t.hl.positions.delete("BTC");
    expect(
      await positionTpsl.request({ coin: "BTC", sl: { triggerPx: "90000" } }, t.userContext()),
    ).toMatchObject({ ok: false, output: { error: "no_position" } });
  });

  it("批准前仓位平掉了 → no_position，什么都不发；mark 越过止损 → price_moved", async () => {
    const { t } = await longWithTpsl();
    const { positionTpsl, approvals } = t.instance();
    const first = (
      await positionTpsl.request({ coin: "BTC", sl: { triggerPx: "95000" } }, t.userContext())
    ).output as AwaitingApprovalOutput;
    const second = (
      await positionTpsl.request(
        { coin: "BTC", sl: { triggerPx: "96000" } },
        t.userContext("call_2"),
      )
    ).output as AwaitingApprovalOutput;
    t.hl.mark = "94000";
    expect(
      resultOf(await approvals.answer(t.bot.botId, first.approvalId, true, "mobile")),
    ).toMatchObject({
      ok: false,
      error: "price_moved",
    });
    t.hl.mark = "100000";
    t.hl.positions.delete("BTC");
    expect(
      resultOf(await approvals.answer(t.bot.botId, second.approvalId, true, "mobile")),
    ).toMatchObject({
      ok: false,
      error: "no_position",
    });
    expect(t.hl.positionTpsls).toHaveLength(0);
  });

  it("提交后被驱逐：新实例按腿 cloid 回读收口，永不重发", async () => {
    const t = await setup();
    t.hl.positions.set("BTC", "-0.01");
    const { positionTpsl, approvals } = t.instance();
    // 让 positionTpsl 永不返回：替身里先挂上、再挂起调用
    const original = t.hl.placePositionTpsl.bind(t.hl);
    t.hl.placePositionTpsl = async (input) => {
      await original(input);
      return new Promise(() => undefined);
    };
    const { approvalId } = (
      await positionTpsl.request({ coin: "BTC", tp: { triggerPx: "90000" } }, t.userContext())
    ).output as AwaitingApprovalOutput;
    void approvals.answer(t.bot.botId, approvalId, true, "mobile");
    await waitFor(() => t.hl.positionTpsls.length === 1);
    expect(t.hl.positionTpsls[0]!.legs[0]).toMatchObject({ isBuy: true, sz: "0" });
    const second = t.instance();
    await second.approvals.recoverInterrupted();
    expect(t.d.repos.approvals.get(approvalId)!.result).toMatchObject({
      ok: true,
      legs: [{ slot: "tp", status: "placed" }],
    });
    expect(t.hl.positionTpsls).toHaveLength(1);
  });
});
