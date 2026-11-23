/**
 * HistoricalOrder：状态事件读投影——快照派生（继承 Order 的 filledSize/orderValue）。
 */
import { describe, expect, it } from "vitest";

import type { HistoricalOrderEntry } from "./AccountDto";
import { HistoricalOrder, historicalOrderFromEntry } from "./HistoricalOrder";

function entry(overrides: Partial<HistoricalOrderEntry> = {}): HistoricalOrderEntry {
  return {
    order: {
      oid: 54744981617,
      coin: "ETH",
      side: "sell",
      limitPx: "1950",
      sz: "0.1",
      origSz: "0.1",
      timestamp: 1_770_000_000_000,
      reduceOnly: false,
      orderType: "Limit",
      triggerCondition: "N/A",
      triggerPx: "0",
      tif: "Gtc",
      isPositionTpsl: false,
      ...(overrides.order ?? {}),
    },
    status: "open",
    statusTimestamp: 1_770_000_000_500,
    ...overrides,
  };
}

describe("historicalOrderFromEntry", () => {
  it("映射快照字段 + status/statusTimestamp，继承 Order 派生可用", () => {
    const o = historicalOrderFromEntry(entry());
    expect(o).toBeInstanceOf(HistoricalOrder);
    expect(o.oid).toBe(54744981617);
    expect(o.status).toBe("open");
    expect(o.statusTimestamp).toBe(1_770_000_000_500);
    expect(o.directionLabel).toBe("Short");
    expect(o.orderValue?.toFixed(2)).toBe("195.00");
    expect(o.filledSize.isZero()).toBe(true);
  });

  it("filled 条快照 sz=0 → filledSize=origSz（双行语义的成交侧）", () => {
    const o = historicalOrderFromEntry(entry({ order: { ...entry().order, sz: "0.0" } }));
    expect(o.size.isZero()).toBe(true);
    expect(o.filledSize.toFixed(4)).toBe("0.1000");
  });
});
