/**
 * candleRange —— 从 candle 序列求区间最高/最低价（纯函数）。
 * 用途：头部 24h High/Low（Ticker / HL ctx 都不含，须从 candle 派生）。
 * 住 kernel 而非某个 context：只吃协议 VO `Candle`，perps / spot 两侧同一份公式。
 */
import BigNumber from "bignumber.js";

import type { Candle } from "./Candle";

export interface CandleHighLow {
  readonly high: BigNumber;
  readonly low: BigNumber;
}

/** 区间最高价（max candle.h）/ 最低价（min candle.l）。空序列或全非有限 → null。 */
export function computeCandleHighLow(candles: readonly Candle[]): CandleHighLow | null {
  let high: BigNumber | null = null;
  let low: BigNumber | null = null;
  for (const c of candles) {
    const h = new BigNumber(c.h);
    const l = new BigNumber(c.l);
    if (h.isFinite() && (high === null || h.gt(high))) high = h;
    if (l.isFinite() && (low === null || l.lt(low))) low = l;
  }
  return high !== null && low !== null ? { high, low } : null;
}
