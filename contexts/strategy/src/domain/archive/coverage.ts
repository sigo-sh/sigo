import {
  isMinuteTimeframe,
  TIMEFRAME_MS,
  type ArchivedTimeframe,
  type Timeframe,
} from "../value-objects/timeframe";
import { minuteCoverageOf } from "./minuteBars";

// 归档覆盖范围 = 可回测区间（spec §4：回测只读归档，超出可用数据的区间截到可用区间）。区间一律 `[from, to)`（ms）。

export interface TimeRange {
  readonly from: number;
  readonly to: number;
}

/** 一条序列（某币某周期的 K 线，或某币的资金费）的采集游标。时刻都是该序列里真实存在的行。 */
export interface SeriesCursor {
  /** 第一行的时刻。 */
  readonly first: number;
  /** 最后一行的时刻（下次从它之后接着抓）。 */
  readonly last: number;
  /** 从这一行起到 `last` 连续无缺口（15m 有补不回来的缺口时，长周期在此之前的桶改抓 HL 原生）。 */
  readonly continuousSince: number;
}

export type SeriesId =
  { readonly kind: "candles"; readonly interval: ArchivedTimeframe } | { readonly kind: "funding" };

/** 一个币在归档里有什么：各周期 K 线与资金费的覆盖范围。 */
export interface MarketCoverage {
  readonly coin: string;
  /** 退市的市场仍保留历史覆盖。 */
  readonly active?: false;
  readonly candles: Readonly<Partial<Record<Timeframe, TimeRange>>>;
  readonly funding: TimeRange | null;
}

/** 可回测区间：某币某周期的 K 线覆盖 + 同币资金费覆盖（资金费缺失的时段回测照常跑，只是不计资金费）。 */
export interface BacktestableRange extends TimeRange {
  readonly coin: string;
  readonly interval: Timeframe;
  readonly funding: TimeRange | null;
}

export function candleCoverage(cursor: SeriesCursor, interval: Timeframe): TimeRange {
  return { from: cursor.first, to: cursor.last + TIMEFRAME_MS[interval] };
}

export function fundingCoverage(cursor: SeriesCursor): TimeRange {
  return { from: cursor.first, to: cursor.last + 1 };
}

/** 某币连续 1m 归档已封存的范围（SIG-206：采集按 1m 进度给出，写进同一份覆盖范围索引）。 */
export interface MinuteSeriesCoverage {
  readonly coin: string;
  readonly range: TimeRange;
}

/** 由各序列游标（与 1m 的封存范围）拼出每个币的覆盖范围（按币名排序，输出稳定）。 */
export function coverageOf(
  series: readonly {
    readonly coin: string;
    readonly id: SeriesId;
    readonly cursor: SeriesCursor;
  }[],
  minutes: readonly MinuteSeriesCoverage[] = [],
): MarketCoverage[] {
  const byCoin = new Map<
    string,
    { candles: Partial<Record<Timeframe, TimeRange>>; funding: TimeRange | null }
  >();
  for (const { coin, id, cursor } of series) {
    const entry = byCoin.get(coin) ?? { candles: {}, funding: null };
    if (id.kind === "funding") entry.funding = fundingCoverage(cursor);
    else entry.candles[id.interval] = candleCoverage(cursor, id.interval);
    byCoin.set(coin, entry);
  }
  for (const { coin, range } of minutes) {
    const entry = byCoin.get(coin) ?? { candles: {}, funding: null };
    entry.candles["1m"] = range;
    byCoin.set(coin, entry);
  }
  return [...byCoin.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([coin, entry]) => ({ coin, candles: entry.candles, funding: entry.funding }));
}

/** 某币某周期的 K 线覆盖：5m 不单独收录，由 1m 的覆盖对齐到整桶得出（SIG-206）。 */
function candlesCoverage(coverage: MarketCoverage, interval: Timeframe): TimeRange | undefined {
  const explicit = coverage.candles[interval];
  if (explicit !== undefined || !isMinuteTimeframe(interval)) return explicit;
  const minutes = coverage.candles["1m"];
  return minutes === undefined ? undefined : (minuteCoverageOf(minutes, interval) ?? undefined);
}

export function backtestableRange(
  coverage: MarketCoverage | null,
  interval: Timeframe,
): BacktestableRange | null {
  const candles = coverage === null ? undefined : candlesCoverage(coverage, interval);
  if (coverage === null || candles === undefined) return null;
  return { coin: coverage.coin, interval, ...candles, funding: coverage.funding };
}
