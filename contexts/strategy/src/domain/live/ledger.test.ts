import { describe, expect, it } from "vitest";

import { emptyLiveLedger, LiveLedger } from "./ledger";
import type { LiveWriteOutcome, LiveWriteRequest } from "./write";

const request = (reduceOnly = false, side: "buy" | "sell" = "buy"): LiveWriteRequest => ({
  deploymentId: "d",
  key: { barOpenTime: 0, seq: 0 },
  override: { coin: "ETH", leverage: 3, maxOrderNotionalUsd: "3000" },
  action: { kind: "order", coin: "ETH", side, size: "1", limitPx: null, type: "ioc", reduceOnly },
});
const receipt = (
  size: string,
  avgPx: string,
  fee?: string,
): Extract<LiveWriteOutcome, { status: "filled" }> => ({
  status: "filled",
  cloid: "c",
  oid: 1,
  filledSize: size,
  avgPx,
  ...(fee === undefined ? {} : { fee }),
});

describe("LiveLedger 只按回执记账", () => {
  it.each(["long", "short"] as const)(
    "%s：部分平仓按比例分摊开仓费用，完全平仓作废已绑定离场声明",
    (direction) => {
      const ledger = new LiveLedger(emptyLiveLedger("1000"));
      const side = direction === "long" ? "buy" : "sell";
      const closeSide = direction === "long" ? "sell" : "buy";
      ledger.fill(request(false, side), "L", null, receipt("0.3", "100", "0.03"), 1);
      ledger.declare({
        kind: "exit",
        id: "stop",
        fromEntry: "L",
        stop: 90,
        limit: null,
        trailOffset: null,
        trailPrice: null,
        reason: null,
      });
      ledger.rest({ intentId: "stop", role: "sl", oid: 10, cloid: null });
      const partial = ledger.fill(
        request(true, closeSide),
        "L",
        null,
        receipt("0.1", direction === "long" ? "110" : "90", "0.01"),
        2,
      );
      expect(partial.trade).toMatchObject({
        size: "0.1",
        grossPnl: "1",
        hlFee: "0.02",
        netPnl: "0.98",
      });
      expect(ledger.snapshot()).toMatchObject({
        realizedPnl: "1",
        fees: "0.04",
        position: { size: "0.2", entryHlFee: "0.02" },
      });
      expect(ledger.equity("100").toFixed()).toBe("1000.96");
      ledger.fill(request(true, closeSide), "L", null, receipt("0.2", "100", "0.02"), 3);
      expect(ledger.snapshot()).toMatchObject({
        realizedPnl: "1",
        fees: "0.06",
        position: null,
        exits: [],
        orders: [],
      });
      expect(ledger.equity("100").toFixed()).toBe("1000.94");
    },
  );

  it("浮点漂移回归：0.1 × 2311 = 231.1，未提供 fee 暂记 0；JSON 往返权益逐字不变", () => {
    const ledger = new LiveLedger(emptyLiveLedger("1000"));
    const settled = ledger.fill(request(), "L", null, receipt("0.1", "2311"), 1);
    expect(settled.fill.notional).toBe("231.1");
    expect(settled.fill.hlFee).toBe("0");
    expect(ledger.snapshot().knownOrders).toEqual([
      { intentId: "L", oid: 1, cloid: "c", role: "entry", recordedSize: "0.1", recordedFee: "0" },
    ]);
    expect(ledger.equity("2311.1").toFixed()).toBe("1000.01");
    const restored = new LiveLedger(
      JSON.parse(JSON.stringify(ledger.snapshot())) as ReturnType<LiveLedger["snapshot"]>,
    );
    expect(restored.view("2311.1")).toEqual(ledger.view("2311.1"));
  });

  it("非法 / 非有限 / 超额成交量与不匹配只减仓在写账前失败", () => {
    const ledger = new LiveLedger(emptyLiveLedger("1000"));
    for (const bad of [
      receipt("NaN", "100"),
      receipt("0", "100"),
      receipt("2", "100"),
      receipt("1", "Infinity"),
      receipt("1", "100", "NaN"),
    ]) {
      expect(() => ledger.fill(request(), "L", null, bad, 1)).toThrow();
      expect(ledger.snapshot()).toEqual(emptyLiveLedger("1000"));
    }
    expect(() => ledger.fill(request(true, "sell"), "L", null, receipt("1", "100"), 1)).toThrow();
  });
});
