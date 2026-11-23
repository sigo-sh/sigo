import { describe, expect, it } from "vitest";

import { summarizeCandleWindow } from "./candleSummary";

const candle = (o: string, h: string, l: string, c: string) => ({ o, h, l, c });

describe("summarizeCandleWindow", () => {
  it("首根开盘 → 末根收盘的涨跌比率，区间最高 / 最低", () => {
    const summary = summarizeCandleWindow([
      candle("100", "105", "99", "104"),
      candle("104", "110", "95", "102"),
      candle("102", "103", "101", "110"),
    ]);
    expect(summary?.changeRatio?.toFixed()).toBe("0.1");
    expect(summary?.high.toFixed()).toBe("110");
    expect(summary?.low.toFixed()).toBe("95");
  });

  it("空列表 → null；首根开盘 ≤ 0 → 涨跌不可算", () => {
    expect(summarizeCandleWindow([])).toBeNull();
    expect(summarizeCandleWindow([candle("0", "1", "0", "1")])?.changeRatio).toBeNull();
  });
});
