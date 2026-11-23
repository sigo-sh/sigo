import { intervalToMs, type CandleInterval } from "@sigla/shared-kernel";

import type { Bar } from "../index";

export function appendTrailingFlatBar(bars: Bar[], toMs: number, interval: CandleInterval): Bar[] {
  const last = bars.at(-1);
  const stepMs = intervalToMs(interval);
  const time = Math.floor(toMs / stepMs) * stepMs - stepMs;
  if (!last || last.time >= time) return bars;

  // 对齐官方尾部展示口径：只复制上一收盘，不填中间缺口，也不制造成交量。
  return [
    ...bars,
    { time, open: last.close, high: last.close, low: last.close, close: last.close, volume: 0 },
  ];
}
