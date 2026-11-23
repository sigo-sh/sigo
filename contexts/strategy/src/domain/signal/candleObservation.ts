import { bucketStart } from "../archive/aggregation";
import type { RunConfig } from "../value-objects/runConfig";
import { TIMEFRAME_MS, type Timeframe } from "../value-objects/timeframe";

export const CANDLE_FIELDS = ["open", "high", "low", "close", "volume"] as const;
export const UTC_CANDLE_FIELDS = ["utcHour", "utcMinute", "utcWeekday"] as const;
export const FUNDING_FIELDS = { rate: "fundingRate", premium: "premium" } as const;
export const ASSET_CTX_FIELDS = [
  "openInterest",
  "openInterestChange",
  "markOracleBasis",
  "volume24h",
] as const;
export const PREDICTED_FUNDING_FIELDS = [
  "predictedFundingRate",
  "binancePredictedFundingRate",
  "bybitPredictedFundingRate",
  "binanceFundingSpread",
  "bybitFundingSpread",
] as const;
export const MARKET_OBSERVATION_FIELDS = [
  ...ASSET_CTX_FIELDS,
  ...PREDICTED_FUNDING_FIELDS,
] as const;
export type MarketObservationField = (typeof MARKET_OBSERVATION_FIELDS)[number];

export function isMarketObservationField(field: CandleRead[0]): field is MarketObservationField {
  return MARKET_OBSERVATION_FIELDS.some((candidate) => candidate === field);
}

export const CANDLE_OBSERVATION_FIELDS = [
  ...CANDLE_FIELDS,
  "tradeCount",
  ...UTC_CANDLE_FIELDS,
  ...Object.values(FUNDING_FIELDS),
  ...MARKET_OBSERVATION_FIELDS,
] as const;

export function isUtcCandleField(
  field: CandleRead[0],
): field is (typeof UTC_CANDLE_FIELDS)[number] {
  return field === "utcHour" || field === "utcMinute" || field === "utcWeekday";
}

export function isFundingField(
  field: CandleRead[0],
): field is (typeof FUNDING_FIELDS)[keyof typeof FUNDING_FIELDS] {
  return field === "fundingRate" || field === "premium";
}

export const CANDLE_OBSERVATION_INTERVALS = ["15m", "1h", "4h", "1d"] as const;
const MAX_CANDLE_SELECTORS = 4;
const MAX_CANDLE_READS = 16;

export type CandleRead = readonly [
  field: (typeof CANDLE_OBSERVATION_FIELDS)[number],
  coin: string | null,
  interval: (typeof CANDLE_OBSERVATION_INTERVALS)[number] | null,
  barsAgo: number,
];
export type CandleObservation = (...read: CandleRead) => number;

export interface CandleColumn {
  readonly from: number;
  readonly stride: number;
  readonly values: Float64Array<ArrayBuffer>;
}

/** 每列只包含该引用在判断时可能读取的 K 线，缺口记为 NaN。 */
export type CandleColumns = Readonly<Record<string, CandleColumn>>;

export function candleReadKey([field, coin, interval, barsAgo]: CandleRead): string {
  return `${coin ?? ""}:${interval ?? ""}:${field}:${barsAgo}`;
}

/** 纯代码与结构化定义使用同一组读取上限。 */
export class CandleReadBudget {
  private readonly selectors = new Set<string>();
  private readonly reads = new Map<string, CandleRead>();

  add(read: CandleRead): string | null {
    const [field, coin, interval] = read;
    if (isUtcCandleField(field)) return null;
    const selector = `${coin ?? ""}:${interval ?? ""}`;
    const key = candleReadKey(read);
    if (!this.selectors.has(selector) && this.selectors.size >= MAX_CANDLE_SELECTORS)
      return `Use at most ${MAX_CANDLE_SELECTORS} candle coin/interval selectors`;
    if (!this.reads.has(key) && this.reads.size >= MAX_CANDLE_READS)
      return `Use at most ${MAX_CANDLE_READS} distinct candle reads`;
    this.selectors.add(selector);
    this.reads.set(key, read);
    return null;
  }

  values(): CandleRead[] {
    return [...this.reads.values()];
  }
}

/** 用预期的开盘时刻定位，防止缺口被上一根更旧的值掩盖。 */
export function observedCandleTime(closedAt: number, interval: Timeframe, barsAgo: number): number {
  return bucketStart(closedAt, interval) - (barsAgo + 1) * TIMEFRAME_MS[interval];
}

export function readObservedCandle(
  columns: CandleColumns | undefined,
  config: Pick<RunConfig, "interval">,
  closedAt: number,
  read: CandleRead,
): number {
  const column = columns?.[candleReadKey(read)];
  if (column === undefined) return Number.NaN;
  const time = observedCandleTime(closedAt, read[2] ?? config.interval, read[3]);
  return column.values[(time - column.from) / column.stride] ?? Number.NaN;
}
