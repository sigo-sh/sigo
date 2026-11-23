import BigNumber from "bignumber.js";

export const MARKET_FUNDING_RANGES = ["1h", "8h", "1d"] as const;

export type MarketFundingRange = (typeof MARKET_FUNDING_RANGES)[number];

export interface MarketFundingRate {
  readonly coin: string;
  readonly time: number;
  readonly fundingRate: string;
}

export interface AggregatedMarketFundingRate {
  readonly time: number;
  readonly fundingRate: BigNumber;
  readonly cumulativeFundingRate: BigNumber;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const MARKET_FUNDING_RANGE_PRESETS: Readonly<
  Record<MarketFundingRange, { readonly bucketMs: number; readonly lookbackMs: number }>
> = {
  "1h": { bucketMs: HOUR_MS, lookbackMs: 7 * DAY_MS },
  "8h": { bucketMs: 8 * HOUR_MS, lookbackMs: 30 * DAY_MS },
  "1d": { bucketMs: DAY_MS, lookbackMs: 90 * DAY_MS },
};

/** 把 HL 每小时市场费率投影为 UI 区间桶；所有费率求和全程保留 BigNumber。 */
export function aggregateMarketFundingHistory(
  source: ReadonlyArray<MarketFundingRate>,
  range: MarketFundingRange,
): ReadonlyArray<AggregatedMarketFundingRate> {
  const intervalMs = MARKET_FUNDING_RANGE_PRESETS[range].bucketMs;
  const bucketRates = new Map<number, BigNumber>();

  for (const row of source) {
    const bucketTime = row.time - (row.time % intervalMs);
    const fundingRate = new BigNumber(row.fundingRate);
    bucketRates.set(
      bucketTime,
      (bucketRates.get(bucketTime) ?? new BigNumber(0)).plus(fundingRate),
    );
  }

  let cumulativeFundingRate = new BigNumber(0);
  return [...bucketRates.entries()]
    .sort(([leftTime], [rightTime]) => leftTime - rightTime)
    .map(([time, fundingRate]) => {
      cumulativeFundingRate = cumulativeFundingRate.plus(fundingRate);
      return { time, fundingRate, cumulativeFundingRate };
    });
}

export interface MarketFundingRateStats {
  readonly count: number;
  /** 区间内逐小时费率的算术平均（小数比率）。 */
  readonly averageRate: BigNumber;
  readonly minRate: BigNumber;
  readonly maxRate: BigNumber;
  /** 区间内费率累加（= 一直持有 1 单位名义价值的累计费率）。 */
  readonly cumulativeRate: BigNumber;
}

/**
 * 一段 HL 市场资金费率历史（主 DEX 逐小时一条）的统计摘要（bot `hl__get_market` 的 24h / 7d 区间）。
 * 空区间 → null（不拿 0 冒充「没有数据」）。
 */
export function summarizeMarketFundingRates(
  rows: ReadonlyArray<MarketFundingRate>,
): MarketFundingRateStats | null {
  if (rows.length === 0) return null;
  const rates = rows.map((row) => new BigNumber(row.fundingRate));
  const cumulativeRate = rates.reduce((sum, rate) => sum.plus(rate), new BigNumber(0));
  return {
    count: rates.length,
    averageRate: cumulativeRate.dividedBy(rates.length),
    minRate: BigNumber.minimum(...rates),
    maxRate: BigNumber.maximum(...rates),
    cumulativeRate,
  };
}
