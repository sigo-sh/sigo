import { describe, expect, it } from "vitest";

import type { Candle } from "@sigla/shared-kernel";

import {
  candlesToProbabilitySeries,
  resolveOutcomeProbabilityWindow,
} from "./outcomeProbabilityHistory";

function candle(c: string, T: number): Candle {
  return { t: T - 1, T, s: "#1230", i: "1m", o: c, c, h: c, l: c, v: "0", n: 0 };
}

describe("resolveOutcomeProbabilityWindow", () => {
  it("1h 窗口取 1m candle、回看 1 小时", () => {
    const now = 1_000_000_000;
    expect(resolveOutcomeProbabilityWindow("1h", now)).toEqual({
      interval: "1m",
      startTime: now - 60 * 60_000,
    });
  });

  it("All 窗口取 1d candle、回看 180 天（协议无创建时间可查，客户端近似）", () => {
    const now = 1_000_000_000;
    expect(resolveOutcomeProbabilityWindow("All", now)).toEqual({
      interval: "1d",
      startTime: now - 180 * 24 * 60 * 60_000,
    });
  });
});

describe("candlesToProbabilitySeries", () => {
  it("逐根取 close 为概率点，时间戳取收盘时刻 T", () => {
    const series = candlesToProbabilitySeries([candle("0.42", 1000), candle("0.5", 2000)]);

    expect(series).toHaveLength(2);
    expect(series[0]?.t).toBe(1000);
    expect(series[0]?.probability.toFixed(2)).toBe("0.42");
    expect(series[1]?.probability.toFixed(2)).toBe("0.50");
  });

  it("close 非有限数的根跳过，不编造概率", () => {
    const series = candlesToProbabilitySeries([candle("abc", 1000), candle("0.6", 2000)]);

    expect(series).toHaveLength(1);
    expect(series[0]?.probability.toFixed(2)).toBe("0.60");
  });

  it("空输入给空数组", () => {
    expect(candlesToProbabilitySeries([])).toEqual([]);
  });
});
