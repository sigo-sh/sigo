/**
 * outcomeProbabilityHistory —— Outcomes 详情页概率折线图的派生（SIGLA-1361）。
 *
 * 数据源：HL 官方 `candleSnapshot` info endpoint（见
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#candle-snapshot），
 * 与交易页 K 线同源（`CandleFeed`，shared-kernel）。Outcome 的 `close` 价即该侧隐含概率——
 * 本页顶部文案已声明 "Prices are probabilities"，HL 结算 1 份 = 1 quoteToken，故协议未另定
 * 概率的「正确」K 线分桶粒度，下方 interval/lookback 是客户端选择（非协议不变量），
 * 与 use24hHighLow 的 24h/1h 选择同类。
 */
import BigNumber from "bignumber.js";

import type { Candle, CandleInterval } from "@sigla/shared-kernel";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** 详情页时间窗 tab（对齐官方窄屏详情页实测的四档）。 */
export type OutcomeProbabilityWindow = "1h" | "1D" | "1W" | "All";

export const OUTCOME_PROBABILITY_WINDOWS: ReadonlyArray<OutcomeProbabilityWindow> = [
  "1h",
  "1D",
  "1W",
  "All",
];

interface OutcomeProbabilityWindowSpec {
  readonly interval: CandleInterval;
  readonly lookbackMs: number;
}

/**
 * 窗口 → candle interval + 回看跨度。粒度随窗口放大（1m → 15m → 1h → 1d），控制单次
 * `candleSnapshot` 请求的根数（HL 单次 ≤5000 根）；`All` 没有市场创建时间可用，回看固定
 * 180 天近似「全部」，比实际更早的部分留空而非编造。
 */
const WINDOW_SPECS: Readonly<Record<OutcomeProbabilityWindow, OutcomeProbabilityWindowSpec>> = {
  "1h": { interval: "1m", lookbackMs: HOUR_MS },
  "1D": { interval: "15m", lookbackMs: DAY_MS },
  "1W": { interval: "1h", lookbackMs: 7 * DAY_MS },
  All: { interval: "1d", lookbackMs: 180 * DAY_MS },
};

export function resolveOutcomeProbabilityWindow(
  window: OutcomeProbabilityWindow,
  nowMs: number,
): { readonly interval: CandleInterval; readonly startTime: number } {
  const spec = WINDOW_SPECS[window];
  return { interval: spec.interval, startTime: nowMs - spec.lookbackMs };
}

export interface OutcomeProbabilityPoint {
  readonly t: number;
  /** 该时刻隐含概率（= candle close，0~1，BigNumber 全程）。 */
  readonly probability: BigNumber;
}

/** candle close → 概率点；`c` 非有限数时跳过该点，不编造。 */
export function candlesToProbabilitySeries(
  candles: ReadonlyArray<Candle>,
): ReadonlyArray<OutcomeProbabilityPoint> {
  const points: OutcomeProbabilityPoint[] = [];
  for (const candle of candles) {
    const probability = new BigNumber(candle.c);
    if (!probability.isFinite()) continue;
    points.push({ t: candle.T, probability });
  }
  return points;
}
