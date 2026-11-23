/**
 * Funding Comparison 排序投影（SIGLA-1368）。
 *
 * 收藏币恒置顶（官方页原文），其余按选中列 + 方向排序；排序列里的 Arb / 费率值随选中的
 * 展示周期变化（同一周期下 `arb = venuePeriodRate - hlPeriodRate` 与列显示值一致）。
 *
 * 🔴 取舍（官方实测口径未覆盖，按最保守解读）：某行该列缺数据（undefined）时，无论升序/降序
 * 都排在**非收藏行的末尾**——缺数据不是「最小值」也不是「最大值」，排在两端都可能被误读成
 * 有效值，排在末尾最不容易被误解。见 SIGLA-1368 Linear 证据 comment。
 */
import type BigNumber from "bignumber.js";

import {
  fundingArb,
  periodFundingRate,
  type FundingTimeHorizon,
} from "../../domain/calculators/FundingComparisonCalculator";
import type { FundingComparisonRow } from "../../domain/entities/FundingComparisonRow";

export const FUNDING_COMPARISON_SORT_KEYS = [
  "market",
  "oi",
  "hl",
  "binance",
  "binanceArb",
  "bybit",
  "bybitArb",
] as const;
export type FundingComparisonSortKey = (typeof FUNDING_COMPARISON_SORT_KEYS)[number];
export type SortDirection = "asc" | "desc";

export interface FundingComparisonOrdering {
  readonly key: FundingComparisonSortKey;
  readonly direction: SortDirection;
}

/** 缺省排序：OI 降序（官方页原文）。 */
export const DEFAULT_FUNDING_COMPARISON_ORDERING: FundingComparisonOrdering = {
  key: "oi",
  direction: "desc",
};

export function nextFundingComparisonOrdering(
  current: FundingComparisonOrdering,
  key: FundingComparisonSortKey,
): FundingComparisonOrdering {
  if (current.key !== key) return { key, direction: key === "market" ? "asc" : "desc" };
  return { key, direction: current.direction === "asc" ? "desc" : "asc" };
}

function sortValue(
  row: FundingComparisonRow,
  key: FundingComparisonSortKey,
  horizon: FundingTimeHorizon,
): BigNumber | string | undefined {
  const hlPeriod =
    row.hlHourlyRate === undefined ? undefined : periodFundingRate(row.hlHourlyRate, horizon);
  switch (key) {
    case "market":
      return row.coin;
    case "oi":
      return row.oiUsd;
    case "hl":
      return hlPeriod;
    case "binance": {
      return row.binanceHourlyRate === undefined
        ? undefined
        : periodFundingRate(row.binanceHourlyRate, horizon);
    }
    case "binanceArb": {
      const binancePeriod =
        row.binanceHourlyRate === undefined
          ? undefined
          : periodFundingRate(row.binanceHourlyRate, horizon);
      return fundingArb(hlPeriod, binancePeriod);
    }
    case "bybit": {
      return row.bybitHourlyRate === undefined
        ? undefined
        : periodFundingRate(row.bybitHourlyRate, horizon);
    }
    case "bybitArb": {
      const bybitPeriod =
        row.bybitHourlyRate === undefined
          ? undefined
          : periodFundingRate(row.bybitHourlyRate, horizon);
      return fundingArb(hlPeriod, bybitPeriod);
    }
  }
}

function compareValues(
  left: BigNumber | string | undefined,
  right: BigNumber | string | undefined,
  direction: SortDirection,
): number {
  if (left === undefined && right === undefined) return 0;
  if (left === undefined) return 1; // 缺数据恒排末尾
  if (right === undefined) return -1;
  const order =
    typeof left === "string" ? left.localeCompare(right as string) : (left.comparedTo(right) ?? 0);
  return direction === "asc" ? order : -order;
}

export function projectFundingComparisonOrdering(
  rows: readonly FundingComparisonRow[],
  ordering: FundingComparisonOrdering,
  horizon: FundingTimeHorizon,
  favoriteCoins: ReadonlySet<string>,
): readonly FundingComparisonRow[] {
  return [...rows].sort((left, right) => {
    const leftFavorite = favoriteCoins.has(left.coin);
    const rightFavorite = favoriteCoins.has(right.coin);
    if (leftFavorite !== rightFavorite) return leftFavorite ? -1 : 1;
    return compareValues(
      sortValue(left, ordering.key, horizon),
      sortValue(right, ordering.key, horizon),
      ordering.direction,
    );
  });
}
