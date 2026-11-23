import { bucketStart } from "../archive/aggregation";
import { TIMEFRAME_MS, type Timeframe } from "../value-objects/timeframe";

// 下一根 K 线收盘的时刻（UTC，SIGLA-1882）：K 线按 UTC 对齐，本根结束 = 下一根开盘。正好在收盘那一刻，那根已收，等下一根。

export function nextCandleClose(interval: Timeframe, now: number): number {
  return bucketStart(now, interval) + TIMEFRAME_MS[interval];
}
