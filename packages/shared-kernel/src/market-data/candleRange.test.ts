import { describe, expect, it } from "vitest";

import type { Candle } from "./Candle";
import { computeCandleHighLow } from "./candleRange";

function candle(h: string, l: string): Candle {
  return { t: 0, T: 0, s: "BTC", i: "1h", o: "0", c: "0", h, l, v: "0", n: 0 };
}

describe("computeCandleHighLow", () => {
  it("空序列 → null", () => {
    expect(computeCandleHighLow([])).toBeNull();
  });

  it("求区间 max(h) / min(l)", () => {
    const r = computeCandleHighLow([candle("100", "90"), candle("120", "95"), candle("110", "80")]);
    expect(r?.high.toString()).toBe("120");
    expect(r?.low.toString()).toBe("80");
  });

  it("跳过非有限值，不污染 max/min", () => {
    const r = computeCandleHighLow([
      candle("100", "90"),
      candle("NaN", "NaN"),
      candle("105", "85"),
    ]);
    expect(r?.high.toString()).toBe("105");
    expect(r?.low.toString()).toBe("85");
  });

  it("全非有限 → null", () => {
    expect(computeCandleHighLow([candle("NaN", "NaN")])).toBeNull();
  });

  it("BigNumber 比较（非字典序）：9 > 10 不成立", () => {
    const r = computeCandleHighLow([candle("9", "9"), candle("10", "10")]);
    expect(r?.high.toString()).toBe("10");
    expect(r?.low.toString()).toBe("9");
  });
});
