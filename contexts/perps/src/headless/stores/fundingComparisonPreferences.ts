/**
 * Funding Comparison 两档持久化偏好（SIGLA-1368）：展示周期 + 排序列。
 * storage 由壳在启动期注入（web 注 localStorage）；未注入或写失败时退化为本会话内存态。
 */
import { useSyncExternalStore } from "react";

import {
  DEFAULT_FUNDING_COMPARISON_ORDERING,
  FUNDING_COMPARISON_SORT_KEYS,
  nextFundingComparisonOrdering,
  type FundingComparisonOrdering,
  type FundingComparisonSortKey,
} from "../../application/funding-comparison/projectFundingComparisonOrdering";
import {
  DEFAULT_FUNDING_TIME_HORIZON,
  FUNDING_TIME_HORIZONS,
  type FundingTimeHorizon,
} from "../../domain/calculators/FundingComparisonCalculator";
import {
  configurePerpsPreferenceStorage,
  createPerpsPreference,
  type PerpsPreferenceStorage,
} from "./perpsPreferenceStore";

export type { PerpsPreferenceStorage as FundingComparisonPreferenceStorage } from "./perpsPreferenceStore";

const FUNDING_COMPARISON_HORIZON_STORAGE_KEY = "sigla.perps.funding-comparison.horizon.v1";
const FUNDING_COMPARISON_ORDERING_STORAGE_KEY = "sigla.perps.funding-comparison.ordering.v1";

/**
 * 装配期：把 Funding Comparison 两档偏好接到壳给的同步字符串 storage（未注入 = 本会话内存态）；
 * 底座带 `preload` 时交出两档键清单（壳的预取型 storage 冷启动要先读这些键）。
 */
export function bindFundingComparisonPreferenceStorage(next: PerpsPreferenceStorage): void {
  configurePerpsPreferenceStorage(next);
  next.preload?.([FUNDING_COMPARISON_HORIZON_STORAGE_KEY, FUNDING_COMPARISON_ORDERING_STORAGE_KEY]);
}

const horizonPreference = createPerpsPreference<FundingTimeHorizon>(
  FUNDING_COMPARISON_HORIZON_STORAGE_KEY,
  DEFAULT_FUNDING_TIME_HORIZON,
  (raw) => FUNDING_TIME_HORIZONS.find((horizon) => horizon === raw) ?? DEFAULT_FUNDING_TIME_HORIZON,
  (value) => value,
);

export function useFundingComparisonHorizon(): readonly [
  FundingTimeHorizon,
  (horizon: FundingTimeHorizon) => void,
] {
  const horizon = useSyncExternalStore(
    horizonPreference.subscribe,
    horizonPreference.read,
    horizonPreference.read,
  );
  return [horizon, horizonPreference.set];
}

function decodeOrdering(raw: string | null): FundingComparisonOrdering {
  if (raw === null) return DEFAULT_FUNDING_COMPARISON_ORDERING;
  const [key, direction] = raw.split(":");
  if (!FUNDING_COMPARISON_SORT_KEYS.some((sortKey) => sortKey === key)) {
    return DEFAULT_FUNDING_COMPARISON_ORDERING;
  }
  return {
    key: key as FundingComparisonSortKey,
    direction: direction === "asc" ? "asc" : "desc",
  };
}

function encodeOrdering(value: FundingComparisonOrdering): string {
  return `${value.key}:${value.direction}`;
}

const orderingPreference = createPerpsPreference<FundingComparisonOrdering>(
  FUNDING_COMPARISON_ORDERING_STORAGE_KEY,
  DEFAULT_FUNDING_COMPARISON_ORDERING,
  decodeOrdering,
  encodeOrdering,
);

/** 列头切换：换列从 `nextFundingComparisonOrdering` 的默认方向起，同列翻转方向，选择即落盘。 */
export function useFundingComparisonOrdering(): readonly [
  FundingComparisonOrdering,
  (key: FundingComparisonSortKey) => void,
] {
  const ordering = useSyncExternalStore(
    orderingPreference.subscribe,
    orderingPreference.read,
    orderingPreference.read,
  );
  return [
    ordering,
    (key: FundingComparisonSortKey) =>
      orderingPreference.set(nextFundingComparisonOrdering(ordering, key)),
  ];
}
