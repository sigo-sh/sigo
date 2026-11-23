/**
 * predictionSearch — 预测面 URL search 参数的**壳侧词汇表 + 归一化**（ticket 04/06）。
 *
 * 分层（ADR-0010/0049 + PRD D4/D5）：category / facet 进 **path**（路由段），正交 refinement
 * （搜索 `q`、类型 `type`）进 **query**。`type` pill 的 slug 词汇是**壳的 curated UI 关切**
 * （内核 `CRYPTO_MARKET_TYPE_SLUGS` 是分类学，壳这份是「pills 显示哪几个 + URL 词汇」）——
 * 与内核解耦，故在壳侧独立列（值与内核分类学对齐，findings/02 坐实）。
 *
 * server-safe 纯数据（无 JSX / 无 Lingui）——路由 `validateSearch` 直接 import，领域白名单来自
 * `@sigla/prediction` 的 published language。
 *
 * 搜索结果页的 `sort` / `status` 与 `q` 一样进入 URL：默认值省略，链接可分享、刷新不丢筛选。
 */

import type { PredictionSearchSort, PredictionSearchStatus } from "@sigla/prediction";
import {
  DEFAULT_PREDICTION_SEARCH_SORT,
  DEFAULT_PREDICTION_SEARCH_STATUS,
  isPredictionSearchSort,
  isPredictionSearchStatus,
} from "@sigla/prediction/shell";

/** 「全部类型」哨兵（= 不过滤、URL 不写 `?type=`；对应 pills 第一档）。 */
export const CRYPTO_TYPE_ALL = "all";

/** 市场类型 pill 的 URL key（= Gamma tag slug；`all`/省略 = 不过滤，不写进 URL）。顺序照官网 pills。 */
export const PREDICTION_TYPE_KEYS = [
  "up-or-down",
  "multi-strikes",
  "neg-risk",
  "hit-price",
] as const;
export type PredictionTypeKey = (typeof PREDICTION_TYPE_KEYS)[number];

/** pills 渲染顺序：All + 四类型。 */
export const CRYPTO_TYPE_PILLS = [CRYPTO_TYPE_ALL, ...PREDICTION_TYPE_KEYS] as const;

const TYPE_SET = new Set<string>(PREDICTION_TYPE_KEYS);

/** URL 里的 type 参是否合法市场类型；非法 / `all` / 缺省 → 视为「全部」（不过滤）。 */
export function isPredictionTypeKey(value: unknown): value is PredictionTypeKey {
  return typeof value === "string" && TYPE_SET.has(value);
}

/** 归一 type search 参：合法 → 该 key；否则 undefined（TanStack 序列化丢弃 undefined ⇒ URL 干净）。 */
export function normalizePredictionType(value: unknown): PredictionTypeKey | undefined {
  return isPredictionTypeKey(value) ? value : undefined;
}

/** 归一 q（搜索词）：非空白 → 原串；否则 undefined（空搜索 = 没搜索，不污染可分享链接）。 */
export function normalizeQuery(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

export function normalizePredictionSearchSort(value: unknown): PredictionSearchSort {
  return isPredictionSearchSort(value) ? value : DEFAULT_PREDICTION_SEARCH_SORT;
}

export function normalizePredictionSearchStatus(value: unknown): PredictionSearchStatus {
  return isPredictionSearchStatus(value) ? value : DEFAULT_PREDICTION_SEARCH_STATUS;
}

export function optionalPredictionSearchSort(
  value: PredictionSearchSort | undefined,
): PredictionSearchSort | undefined {
  return value === undefined || value === DEFAULT_PREDICTION_SEARCH_SORT ? undefined : value;
}

export function optionalPredictionSearchStatus(
  value: PredictionSearchStatus | undefined,
): PredictionSearchStatus | undefined {
  return value === undefined || value === DEFAULT_PREDICTION_SEARCH_STATUS ? undefined : value;
}
