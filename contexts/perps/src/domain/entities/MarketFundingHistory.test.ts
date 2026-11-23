import { describe, expect, it } from "vitest";

import {
  aggregateMarketFundingHistory,
  summarizeMarketFundingRates,
  type MarketFundingRate,
} from "./MarketFundingHistory";

const HOUR_MS = 60 * 60 * 1000;

function rate(time: number, fundingRate: string): MarketFundingRate {
  return { coin: "ETH", time, fundingRate };
}

describe("aggregateMarketFundingHistory", () => {
  it("按 8h 桶聚合市场费率，并用 BigNumber 精确滚动累计", () => {
    const rows = aggregateMarketFundingHistory(
      [
        rate(0, "0.1"),
        rate(HOUR_MS, "0.2"),
        rate(8 * HOUR_MS, "-0.05"),
        rate(9 * HOUR_MS, "0.000000000000000001"),
      ],
      "8h",
    );

    expect(rows.map((row) => row.fundingRate.toFixed())).toEqual(["0.3", "-0.049999999999999999"]);
    expect(rows.map((row) => row.cumulativeFundingRate.toFixed())).toEqual([
      "0.3",
      "0.250000000000000001",
    ]);
    expect(rows.map((row) => row.time)).toEqual([0, 8 * HOUR_MS]);
  });

  it("按绝对 UTC 边界聚合 1h 与 D，并先按时间排序", () => {
    const source = [
      rate(25 * HOUR_MS, "0.03"),
      rate(HOUR_MS + 1, "0.02"),
      rate(HOUR_MS - 1, "0.01"),
    ];

    expect(aggregateMarketFundingHistory(source, "1h").map((row) => row.time)).toEqual([
      0,
      HOUR_MS,
      25 * HOUR_MS,
    ]);
    expect(aggregateMarketFundingHistory(source, "1d").map((row) => row.time)).toEqual([
      0,
      24 * HOUR_MS,
    ]);
  });
});

describe("summarizeMarketFundingRates", () => {
  it("平均 / 最小 / 最大 / 累计全程 BigNumber", () => {
    const stats = summarizeMarketFundingRates([
      { coin: "BTC", time: 1, fundingRate: "0.0000125" },
      { coin: "BTC", time: 2, fundingRate: "-0.000005" },
      { coin: "BTC", time: 3, fundingRate: "0.00003" },
    ]);
    expect(stats?.count).toBe(3);
    expect(stats?.averageRate.toFixed()).toBe("0.0000125");
    expect(stats?.minRate.toFixed()).toBe("-0.000005");
    expect(stats?.maxRate.toFixed()).toBe("0.00003");
    expect(stats?.cumulativeRate.toFixed()).toBe("0.0000375");
  });

  it("空区间 → null", () => {
    expect(summarizeMarketFundingRates([])).toBeNull();
  });
});
