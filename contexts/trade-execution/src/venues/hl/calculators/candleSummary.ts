import type BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel/server";

/** K 线区间摘要（bot `hl__get_candles` 的走势描述原料）：首根开盘 → 末根收盘的涨跌，区间最高 / 最低。 */
export interface CandleWindowSummary {
  /** (末根 close − 首根 open) ÷ 首根 open；首根 open ≤ 0 时 null。 */
  readonly changeRatio: BigNumber | null;
  readonly high: BigNumber;
  readonly low: BigNumber;
}

/** 按时间升序的 K 线；空列表 → null。 */
export function summarizeCandleWindow(
  candles: ReadonlyArray<{
    readonly o: string;
    readonly c: string;
    readonly h: string;
    readonly l: string;
  }>,
): CandleWindowSummary | null {
  const first = candles[0];
  const last = candles.at(-1);
  if (first === undefined || last === undefined) return null;
  const open = safeBN(first.o);
  let high = safeBN(first.h);
  let low = safeBN(first.l);
  for (const candle of candles) {
    const h = safeBN(candle.h);
    const l = safeBN(candle.l);
    if (h.gt(high)) high = h;
    if (l.lt(low)) low = l;
  }
  return {
    changeRatio: open.gt(0) ? safeBN(last.c).minus(open).dividedBy(open) : null,
    high,
    low,
  };
}
