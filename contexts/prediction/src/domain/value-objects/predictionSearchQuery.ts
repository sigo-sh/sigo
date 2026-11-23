export const PREDICTION_SEARCH_SORTS = ["trend", "liq", "vol", "new", "end", "comp"] as const;

export type PredictionSearchSort = (typeof PREDICTION_SEARCH_SORTS)[number];

export const PREDICTION_SEARCH_STATUSES = ["active", "resolved", "all"] as const;

export type PredictionSearchStatus = (typeof PREDICTION_SEARCH_STATUSES)[number];

const SEARCH_SORT_SET = new Set<string>(PREDICTION_SEARCH_SORTS);
const SEARCH_STATUS_SET = new Set<string>(PREDICTION_SEARCH_STATUSES);

export function isPredictionSearchSort(value: unknown): value is PredictionSearchSort {
  return typeof value === "string" && SEARCH_SORT_SET.has(value);
}

export function isPredictionSearchStatus(value: unknown): value is PredictionSearchStatus {
  return typeof value === "string" && SEARCH_STATUS_SET.has(value);
}

/** URL / BFF 白名单的单一默认值。 */
export const DEFAULT_PREDICTION_SEARCH_SORT: PredictionSearchSort = "trend";
export const DEFAULT_PREDICTION_SEARCH_STATUS: PredictionSearchStatus = "active";
