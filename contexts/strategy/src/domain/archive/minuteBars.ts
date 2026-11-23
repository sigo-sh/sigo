import type { ArchiveCandle } from "../value-objects/marketData";
import { TIMEFRAME_MS, type MinuteTimeframe } from "../value-objects/timeframe";
import { bucketStart, combineBucket } from "./aggregation";
import type { TimeRange } from "./coverage";

// 分钟周期的 K 线（spec §14.7，SIG-206）：1m 判断直接读连续 1m 归档（SIG-193，UTC 小时块）；5m 不另采、不另存，由齐全的五根 1m
// 聚合——按 UTC 五分钟对齐，口径同 `combineBucket`（第一根有成交子线的开盘、按有成交子线比高低、最后一根收盘、量与笔数求和，
// 全部零成交用前收占位），缺子线的桶不出（docs/spikes/strategy-minute-archive/FINDINGS.md「分块、修订与 5m」）。

/** 读 `[from, to)` 里开盘的 `interval` K 线要读的 1m 区间：两端按周期向上对齐，桶在区间里开盘就要它的全部子线。 */
export function minuteSpanOf(interval: MinuteTimeframe, from: number, to: number): TimeRange {
  const span = TIMEFRAME_MS[interval];
  const alignUp = (time: number) => (time % span === 0 ? time : bucketStart(time, interval) + span);
  return { from: alignUp(from), to: alignUp(to) };
}

/**
 * 升序的 1m → `interval` 的 K 线（开盘在 `[from, to)` 内、子线齐全的桶，升序）。1m 原样按区间筛；重复或乱序的输入视为上游
 * 错误直接抛。
 */
export function minuteBars(
  minutes: readonly ArchiveCandle[],
  interval: MinuteTimeframe,
  from: number,
  to: number,
): ArchiveCandle[] {
  let previous = -1;
  for (const minute of minutes) {
    if (minute.time <= previous) throw new Error("minute candles must be strictly ascending");
    previous = minute.time;
  }
  const inRange = (time: number) => time >= from && time < to;
  if (interval === "1m") return minutes.filter((minute) => inRange(minute.time));
  const perBucket = TIMEFRAME_MS[interval] / TIMEFRAME_MS["1m"];
  const bars: ArchiveCandle[] = [];
  let parts: ArchiveCandle[] = [];
  const flush = () => {
    const [first] = parts;
    if (first !== undefined && parts.length === perBucket && inRange(first.time)) {
      bars.push(combineBucket(first.time, parts));
    }
    parts = [];
  };
  for (const minute of minutes) {
    const start = bucketStart(minute.time, interval);
    if (parts[0] !== undefined && bucketStart(parts[0].time, interval) !== start) flush();
    // 桶内缺了前面的子线（第一根不在桶首、或中间断档）：这桶不出，后面同桶的子线一并丢掉。
    if (minute.time !== start + parts.length * TIMEFRAME_MS["1m"]) {
      parts = [];
      continue;
    }
    parts.push(minute);
  }
  flush();
  return bars;
}

/** 由 1m 的覆盖范围得出 `interval` 的：两端向内对齐到整桶（只有整桶才出得来）；对齐后没有整桶 → null。 */
export function minuteCoverageOf(minutes: TimeRange, interval: MinuteTimeframe): TimeRange | null {
  if (interval === "1m") return minutes;
  const { from } = minuteSpanOf(interval, minutes.from, minutes.from);
  const to = bucketStart(minutes.to, interval);
  return to > from ? { from, to } : null;
}
