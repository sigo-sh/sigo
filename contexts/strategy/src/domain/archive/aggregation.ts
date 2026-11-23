import BigNumber from "bignumber.js";

import type { ArchiveCandle } from "../value-objects/marketData";
import { TIMEFRAME_MS, type Timeframe } from "../value-objects/timeframe";

// 15m → 1h / 4h / 1d 聚合（spec §6：持续采集只抓 15m，长周期由 15m 聚合，每天再和 HL 原生 K 线对账）。
//
// 口径以 HL 原生 K 线为准（官方文档没写，2026-11-01 用 mainnet BTC / XTEN 的 15m 与原生 1h / 4h / 1d 逐根实测，结论见
// docs/spikes/hl-candle-aggregation/FINDINGS.md，由本目录 `aggregation.test.ts` 的录制夹具守住）：
// - 桶按 UTC 对齐（`candleSnapshot` 的 `t` 是桶的开盘时刻，4h 落在 00/04/…/20 点，1d 落在 00:00 UTC）。
// - HL 对没有成交的时段照样出 K 线：`v = 0`，OHLC 全是上一根的收盘价占位。原生长周期的 open / high / low 只取**有成交**
//   的子 K 线——占位价若参与，open 会是上一根收盘、low / high 会被占位价拉偏（XTEN 1h 实测）。
//   全桶都没成交时，原生长周期本身也是占位（OHLC = 上一根收盘），取第一根子 K 线的占位即可。
// - close = 最后一根子 K 线的 close（没成交的子 K 线收盘价 = 上一笔成交价，口径一致）；volume = 子 K 线成交量之和。
// - 子 K 线不齐的桶（采集缺口）不出：聚合序列只追加，后面的桶得等前面的补齐（见 `continuity.ts` 的回退规则）。
// 价格只比大小、成交量求和，全程 BigNumber（铁律 3）；输出保留 HL 原样的十进制字符串（成交量是 BigNumber 的十进制表示）。
// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#candle-snapshot

/** 只抓这一种周期，其余由它聚合。 */
export const BASE_INTERVAL = "15m" satisfies Timeframe;

/** 由 15m 聚合出来的周期。 */
export const AGGREGATED_INTERVALS = ["1h", "4h", "1d"] as const satisfies readonly Timeframe[];

export type AggregatedInterval = (typeof AGGREGATED_INTERVALS)[number];

/** 时刻所在桶的开盘时刻（UTC 对齐）。时间戳是计数，不是金融值。 */
export function bucketStart(time: number, interval: Timeframe): number {
  return time - (time % TIMEFRAME_MS[interval]);
}

/** 一根 K 线在 `now` 时是否已收盘（下一根开盘时刻已到）。 */
export function isClosed(candle: { readonly time: number }, interval: Timeframe, now: number) {
  return candle.time + TIMEFRAME_MS[interval] <= now;
}

function isTraded(candle: ArchiveCandle): boolean {
  return !new BigNumber(candle.volume).isZero();
}

/** 任一子 K 线没有笔数时，这桶的笔数也未知。 */
function sumTradeCounts(parts: readonly ArchiveCandle[]): number | undefined {
  let total = 0;
  for (const { n } of parts) {
    if (n === undefined) return undefined;
    total += n;
  }
  return total;
}

/** 历史回补只取齐全桶的笔数，逐桶处理以保留采集缺口之后的数据。 */
export function aggregateTradeCounts(
  base: readonly ArchiveCandle[],
  interval: AggregatedInterval,
): Map<number, number> {
  const parts = new Map<number, ArchiveCandle[]>();
  for (const row of base) {
    const time = bucketStart(row.time, interval);
    const bucket = parts.get(time) ?? [];
    bucket.push(row);
    parts.set(time, bucket);
  }
  const counts = new Map<number, number>();
  const perBucket = TIMEFRAME_MS[interval] / TIMEFRAME_MS[BASE_INTERVAL];
  for (const [time, bucket] of parts) {
    if (bucket.length !== perBucket) continue;
    const n = sumTradeCounts(bucket);
    if (n !== undefined) counts.set(time, n);
  }
  return counts;
}

/** 一桶子 K 线（已按时间升序、齐全）→ 一根长周期 K 线。 */
export function combineBucket(time: number, parts: readonly ArchiveCandle[]): ArchiveCandle {
  const [first] = parts;
  const last = parts.at(-1);
  if (first === undefined || last === undefined) throw new Error("cannot combine an empty bucket");
  const traded = parts.filter(isTraded);
  const [opening = first, ...rest] = traded.length > 0 ? traded : [first];
  let high = opening.high;
  let low = opening.low;
  for (const part of rest) {
    if (new BigNumber(part.high).isGreaterThan(high)) high = part.high;
    if (new BigNumber(part.low).isLessThan(low)) low = part.low;
  }
  const volume = parts.reduce((sum, part) => sum.plus(part.volume), new BigNumber(0));
  const n = sumTradeCounts(parts);
  return {
    time,
    open: opening.open,
    high,
    low,
    close: last.close,
    volume: volume.toFixed(),
    ...(n === undefined ? {} : { n }),
  };
}

export interface AggregationResult {
  /** 齐全且已收盘的桶，升序。 */
  readonly candles: readonly ArchiveCandle[];
  /** 下一根要出的桶的开盘时刻（下次从这里接着聚合）。 */
  readonly next: number;
  /** `next` 那一桶在 `until` 之内但子 K 线不齐（采集缺口）；false = 只是还没到 `until`。 */
  readonly incomplete: boolean;
}

/**
 * 从 `from`（某桶开盘时刻）起，把升序的 15m K 线聚合成 `interval` 的 K 线，直到第一个不齐的桶、或越过 `until`
 *（15m 已收录到的末端，不含）为止。`base` 可以多给（早于 `from` 的忽略）；重复或乱序的输入视为上游错误直接抛。
 */
export function aggregateFrom(
  base: readonly ArchiveCandle[],
  interval: AggregatedInterval,
  from: number,
  until: number,
): AggregationResult {
  if (bucketStart(from, interval) !== from) {
    throw new Error(`aggregation must start at a ${interval} bucket boundary`);
  }
  const step = TIMEFRAME_MS[BASE_INTERVAL];
  const span = TIMEFRAME_MS[interval];
  const perBucket = span / step;
  const byTime = new Map<number, ArchiveCandle>();
  let previous = -1;
  for (const candle of base) {
    if (candle.time <= previous) throw new Error("base candles must be strictly ascending");
    previous = candle.time;
    if (candle.time >= from) byTime.set(candle.time, candle);
  }
  const candles: ArchiveCandle[] = [];
  let start = from;
  for (; start + span <= until; start += span) {
    const parts: ArchiveCandle[] = [];
    for (let index = 0; index < perBucket; index += 1) {
      const part = byTime.get(start + index * step);
      if (part === undefined) return { candles, next: start, incomplete: true };
      parts.push(part);
    }
    candles.push(combineBucket(start, parts));
  }
  return { candles, next: start, incomplete: false };
}
