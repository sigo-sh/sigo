// 概率图的时间框档（照稿 pred-core.jsx `PRED_TFS`）——档名是符号（`1H`/`ALL`），非可译文案，
// 故住数据模块、不进 Lingui（同 K 线的 `KLINE_INTERVALS` 先例）。
//
// 值域来自内核 `PriceHistoryInterval`：只有这六个档，写错在编译期就红。
import type { PriceHistoryInterval } from "@sigla/prediction";

export interface PredictionIntervalOption {
  readonly value: PriceHistoryInterval;
  readonly label: string;
}

export const PREDICTION_INTERVALS: readonly PredictionIntervalOption[] = [
  { value: "1h", label: "1H" },
  { value: "6h", label: "6H" },
  { value: "1d", label: "1D" },
  { value: "1w", label: "1W" },
  { value: "1m", label: "1M" },
  { value: "max", label: "ALL" },
];

/** 首屏默认档：1 个月——横幅之外，详情页要回答的是「这是新趋势还是长期共识」。 */
export const DEFAULT_PREDICTION_INTERVAL: PriceHistoryInterval = "1m";
