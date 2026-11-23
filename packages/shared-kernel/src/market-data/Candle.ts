/**
 * Candle —— HL `candleSnapshot` / `candle` WS 的 OHLCV 原语（领域中立，ADR-0008 Amendment 第三桶）。
 *
 * candle 是 per-coin per-subscription、对 perp/spot 同形、无 context 专属语义的市场数据：
 * 解码只是字段直拷 + interval 枚举，没有「哪些 key 是本 context」式领域判断（对比 allMids
 * 的 F1 过滤 / webData2 的持仓投影）。故归 shared-kernel，与 HyperliquidPriceFormat / Money 同类。
 *
 * 金融数值字段（OHLC/V）全 string，本层不做数值算术——TradingView 渲染前出口处 `Number()`
 * 转换属「展示层例外」，不参与撮合 / 下单 / PnL 路径。
 */
import type { CandleSnapshotResponse } from "@nktkas/hyperliquid";

/** HL 接受的全部 candle 周期（HL valibot schema）。 */
export const HL_CANDLE_INTERVALS = [
  "1m",
  "3m",
  "5m",
  "15m",
  "30m",
  "1h",
  "2h",
  "4h",
  "8h",
  "12h",
  "1d",
  "3d",
  "1w",
  "1M",
] as const;

export type CandleInterval = (typeof HL_CANDLE_INTERVALS)[number];

/**
 * 单根 K 线（HL `candleSnapshot` / `candle` WS 共用 shape）。
 */
export interface Candle {
  /** Opening timestamp (ms since epoch)。 */
  readonly t: number;
  /** Closing timestamp (ms since epoch)。 */
  readonly T: number;
  /** Asset symbol（coin）。 */
  readonly s: string;
  /** Interval。 */
  readonly i: CandleInterval;
  readonly o: string;
  readonly c: string;
  readonly h: string;
  readonly l: string;
  /** Volume in base currency。 */
  readonly v: string;
  /** Number of trades in this candle。 */
  readonly n: number;
}

/** `getCandleSnapshot` 请求参数。 */
export interface CandleSnapshotRequest {
  readonly coin: string;
  readonly interval: CandleInterval;
  /** Start time (ms since epoch)。 */
  readonly startTime: number;
  /** End time (ms since epoch)；省略表示到 now。 */
  readonly endTime?: number;
}

export function isCandleInterval(v: unknown): v is CandleInterval {
  return typeof v === "string" && (HL_CANDLE_INTERVALS as ReadonlyArray<string>).includes(v);
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const INTERVAL_TO_MS: Readonly<Record<CandleInterval, number>> = {
  "1m": MINUTE_MS,
  "3m": 3 * MINUTE_MS,
  "5m": 5 * MINUTE_MS,
  "15m": 15 * MINUTE_MS,
  "30m": 30 * MINUTE_MS,
  "1h": HOUR_MS,
  "2h": 2 * HOUR_MS,
  "4h": 4 * HOUR_MS,
  "8h": 8 * HOUR_MS,
  "12h": 12 * HOUR_MS,
  "1d": DAY_MS,
  "3d": 3 * DAY_MS,
  "1w": 7 * DAY_MS,
  // 1M 近似 30 天；仅用于 datafeed gap 检测 / 分页窗口估算，不参与金融算术
  "1M": 30 * DAY_MS,
};

/**
 * 周期长度毫秒数；`1M` 近似 30 天。仅用于 datafeed gap 检测 / 分页窗口估算。
 */
export function intervalToMs(iv: CandleInterval): number {
  return INTERVAL_TO_MS[iv];
}

/**
 * SDK raw candle（`candleSnapshot` 条目 / `candle` WS event 同 shape）→ domain `Candle`。
 * 纯字段直拷，零数值算术。
 */
export function mapCandle(raw: CandleSnapshotResponse[number]): Candle {
  return {
    t: raw.t,
    T: raw.T,
    s: raw.s,
    i: raw.i,
    o: raw.o,
    c: raw.c,
    h: raw.h,
    l: raw.l,
    v: raw.v,
    n: raw.n,
  };
}
