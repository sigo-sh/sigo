// K 线周期（spec §3）：M1 开 15m / 1h / 4h / 1d，M3 起放开 5m / 1m（spec §14.7，SIG-206），所有用户可用。HL 原生支持
// 1m–1M（info endpoint `candleSnapshot`）：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint

export const TIMEFRAMES = ["1m", "5m", "15m", "1h", "4h", "1d"] as const;

export type Timeframe = (typeof TIMEFRAMES)[number];

/**
 * 行情归档按月分块存的周期（spec §6）：持续采集 15m，1h / 4h / 1d 由它聚合。采集、月块格式与对账只认这几档。
 */
export const ARCHIVED_TIMEFRAMES = [
  "15m",
  "1h",
  "4h",
  "1d",
] as const satisfies readonly Timeframe[];

export type ArchivedTimeframe = (typeof ARCHIVED_TIMEFRAMES)[number];

/** 由连续 1m 归档（SIG-193，UTC 小时块）读出的周期：1m 原样，5m 由齐全的五根 1m 聚合。 */
export const MINUTE_TIMEFRAMES = ["1m", "5m"] as const satisfies readonly Timeframe[];

export type MinuteTimeframe = (typeof MINUTE_TIMEFRAMES)[number];

const MINUTE_MS = 60_000;

/** 每根 K 线的时长（毫秒）。时间戳是计数，不是金融值。 */
export const TIMEFRAME_MS: Readonly<Record<Timeframe, number>> = {
  "1m": MINUTE_MS,
  "5m": 5 * MINUTE_MS,
  "15m": 15 * MINUTE_MS,
  "1h": 60 * MINUTE_MS,
  "4h": 240 * MINUTE_MS,
  "1d": 1440 * MINUTE_MS,
};

export function isTimeframe(value: string): value is Timeframe {
  return (TIMEFRAMES as readonly string[]).includes(value);
}

export function isArchivedTimeframe(value: string): value is ArchivedTimeframe {
  return (ARCHIVED_TIMEFRAMES as readonly string[]).includes(value);
}

export function isMinuteTimeframe(value: string): value is MinuteTimeframe {
  return (MINUTE_TIMEFRAMES as readonly string[]).includes(value);
}
