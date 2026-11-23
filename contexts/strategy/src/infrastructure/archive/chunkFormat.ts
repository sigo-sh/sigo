import { z } from "zod";

import type { ArchiveReadOptions } from "../../application/ports";
import { MINUTE_MS } from "../../domain/archive/intrabarWatch";
import {
  chunkRevisionAsOf,
  EMPTY_MANIFEST,
  type RevisionManifest,
} from "../../domain/archive/revisions";
import {
  singleMarginTier,
  type ArchiveCandle,
  type MarketSpec,
} from "../../domain/value-objects/marketData";
import {
  ARCHIVED_TIMEFRAMES,
  TIMEFRAME_MS,
  type ArchivedTimeframe,
} from "../../domain/value-objects/timeframe";

// 行情归档的对象格式（spec §6）：按 `<币种>/<周期>/<年-月>` 分块，只追加；每块带数据修订号。读写两端共用。
//
// 键：
//   candles/<coin>/<interval>/<YYYY-MM>.json  → CandleChunk（修订 1）
//   funding/<coin>/<YYYY-MM>.json             → FundingChunk（修订 1）
//   asset-ctx/<coin>/<YYYY-MM-DDTHH>.json      → OI、基差等行情，UTC 小时封块（修订 1）
//   predicted-fundings/<coin>/<YYYY-MM-DD>/<HH>.json → 预测资金费率，UTC 小时封块（修订 1）
//   markets/<coin>.json                       → MarketChunk（szDecimals / maxLeverage / 保证金分档，取自 HL `meta`；修订 1）
//   candles/<coin>/1m/<YYYY-MM-DD>/<HH>.json  → MinuteHourChunk（SIG-193，UTC 小时封块，修订 1）
//   candles/<coin>/1m/<YYYY-MM-DD>.json       → SIGLA-1878 旧盘中检查日块，无修订号，已停止写入
//   <上面任一键去掉 .json>.r<N>.json           → 该分块的修订 N（N > 1，更正时另存，旧修订原样保留）
//   revisions.json                            → RevisionManifest（当前修订计数 + 哪些分块有哪些修订；没有 = 从未更正）
//   coverage.json                             → 覆盖范围索引（可回测区间 API 读它；15m 及以上与资金费）
//   minute-coverage.json                      → 连续 1m 已写进 R2 的范围（SIG-206，1m / 5m 的可回测区间读它）

const DECIMAL = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const decimal = z.string().regex(DECIMAL);
const MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const coin = z.string().regex(/^[A-Za-z0-9]{1,20}$/);
const revision = z.number().int().min(1);
const time = z.number().int().min(0);
/** K 线一行：`[开盘时刻 ms, open, high, low, close, volume]`。 */
const candleFields = [z.number().int(), decimal, decimal, decimal, decimal, decimal] as const;
const countedCandleRow = z.tuple([...candleFields, z.number().int().min(0).optional()]);

export const CandleChunkSchema = z.strictObject({
  v: z.literal(1),
  coin,
  interval: z.enum(ARCHIVED_TIMEFRAMES),
  month: z.string().regex(MONTH),
  revision,
  /** `[开盘时刻 ms, open, high, low, close, volume, n?]`，升序。 */
  candles: z.array(countedCandleRow),
});

export const MinuteHourChunkSchema = z
  .strictObject({
    v: z.literal(1),
    coin,
    interval: z.literal("1m"),
    hour: time,
    revision,
    candles: z.array(countedCandleRow).min(1).max(60),
  })
  .refine(
    ({ hour, candles }) =>
      hour % TIMEFRAME_MS["1h"] === 0 &&
      candles.every(
        ([at], index) =>
          at % MINUTE_MS === 0 &&
          at >= hour &&
          at < hour + TIMEFRAME_MS["1h"] &&
          at > (candles[index - 1]?.[0] ?? -1),
      ),
  );

export const FundingChunkSchema = z.strictObject({
  v: z.literal(1),
  coin,
  month: z.string().regex(MONTH),
  revision,
  /** `[结算时刻 ms, 费率, premium?]`，升序。 */
  rates: z.array(z.tuple([z.number().int(), decimal, decimal.optional()])),
});

export const AssetCtxChunkSchema = z.strictObject({
  v: z.literal(1),
  revision: z.literal(1),
  coin,
  hour: time,
  samples: z
    .array(z.tuple([time, decimal, decimal, decimal, decimal.nullable(), decimal]))
    .min(1)
    .max(60),
});

export const PredictedFundingVenuesSchema = z.array(
  z.tuple([
    z.string().min(1),
    z
      .object({
        fundingRate: decimal,
        nextFundingTime: time,
        fundingIntervalHours: z.number().positive().optional(),
      })
      .nullable(),
  ]),
);

export const PredictedFundingChunkSchema = z.strictObject({
  v: z.literal(1),
  coin,
  hour: time,
  revision,
  /** 按取样时刻升序，缺失分钟无行。 */
  samples: z.array(z.tuple([time, PredictedFundingVenuesSchema])).min(1),
});

export const MarketChunkSchema = z.strictObject({
  v: z.literal(1),
  coin,
  szDecimals: z.number().int().min(0).max(10),
  maxLeverage: z.number().int().min(1).max(100),
  /**
   * 保证金分档 `[名义价值下限, 该档最高杠杆]`，按下限升序（SIGLA-1874 起写）。更早写下的修订没有这一项，读成单档；
   * 采集端发现缺了会补一个新修订。
   */
  marginTiers: z
    .array(z.tuple([decimal, z.number().int().min(1).max(100)]))
    .min(1)
    .optional(),
  revision,
});

export const ManifestSchema = z.strictObject({
  v: z.literal(1),
  current: revision,
  chunks: z.record(z.string(), z.array(revision)),
});

const range = z.strictObject({ from: time, to: time });

export const CoverageIndexSchema = z.strictObject({
  v: z.literal(1),
  updatedAt: time,
  markets: z.array(
    z.strictObject({
      coin,
      candles: z.partialRecord(z.enum(ARCHIVED_TIMEFRAMES), range),
      funding: range.nullable(),
    }),
  ),
});

/**
 * 连续 1m 归档已写进 R2 的范围（SIG-206）：和 `coverage.json` 分开存，那份的格式不变——旧版本的 Worker（回滚、staging 晚于
 * production 发版）照常读得懂。1m / 5m 的可回测区间只看这份。
 */
export const MinuteCoverageIndexSchema = z.strictObject({
  v: z.literal(1),
  updatedAt: time,
  markets: z.array(z.strictObject({ coin, from: time, to: time })),
});

export type CandleChunk = z.infer<typeof CandleChunkSchema>;
export type FundingChunk = z.infer<typeof FundingChunkSchema>;
export type MarketChunk = z.infer<typeof MarketChunkSchema>;
export type PredictedFundingChunk = z.infer<typeof PredictedFundingChunkSchema>;
export type MinuteHourChunk = z.infer<typeof MinuteHourChunkSchema>;

export function candleRow(candle: ArchiveCandle): CandleChunk["candles"][number] {
  const { time, open, high, low, close, volume, n } = candle;
  const fields = [time, open, high, low, close, volume] as const;
  return n === undefined ? [...fields] : [...fields, n];
}

/** 市场参数 → 分块正文（不含修订号）。 */
export function marketChunkBody(market: MarketSpec): Omit<MarketChunk, "revision"> {
  return {
    v: 1,
    coin: market.coin,
    szDecimals: market.szDecimals,
    maxLeverage: market.maxLeverage,
    marginTiers: market.marginTiers.map((tier) => [tier.lowerBound, tier.maxLeverage]),
  };
}

/** 分块 → 市场参数；SIGLA-1874 之前写下的修订没有分档，按单档读。 */
export function marketSpecOf(chunk: MarketChunk): MarketSpec {
  return {
    coin: chunk.coin,
    szDecimals: chunk.szDecimals,
    maxLeverage: chunk.maxLeverage,
    marginTiers:
      chunk.marginTiers?.map(([lowerBound, maxLeverage]) => ({ lowerBound, maxLeverage })) ??
      singleMarginTier(chunk.maxLeverage),
  };
}
export type CoverageIndex = z.infer<typeof CoverageIndexSchema>;
export const InactiveMarketsSchema = z.array(coin);
export type MinuteCoverageIndex = z.infer<typeof MinuteCoverageIndexSchema>;

/** 分块的来源：没有这块 → null；取到的是未校验的 JSON。 */
export interface ChunkSource {
  get(key: string): Promise<unknown>;
  firstKey(prefix: string): Promise<string | null>;
}

/** 可写的分块存储（R2）。只有生产环境的采集 DO 写；staging 只读同一个桶。 */
export interface ChunkBucket extends ChunkSource {
  put(key: string, value: unknown): Promise<void>;
}

export class ArchiveFormatError extends Error {
  constructor(key: string) {
    super(`market archive chunk ${key} is malformed`);
    this.name = "ArchiveFormatError";
  }
}

export const archiveKeys = {
  candles: (coinName: string, interval: ArchivedTimeframe, month: string) =>
    `candles/${coinName}/${interval}/${month}.json`,
  funding: (coinName: string, month: string) => `funding/${coinName}/${month}.json`,
  market: (coinName: string) => `markets/${coinName}.json`,
  minuteHour: (coinName: string, hour: number) => {
    const iso = new Date(hour).toISOString();
    return `candles/${coinName}/1m/${iso.slice(0, 10)}/${iso.slice(11, 13)}.json`;
  },
  predictedFunding: (coinName: string, isoHour: string) =>
    `predicted-fundings/${coinName}/${isoHour.slice(0, 10)}/${isoHour.slice(11, 13)}.json`,
  assetCtx: (coinName: string, isoHour: string) =>
    `asset-ctx/${encodeURIComponent(coinName)}/${isoHour}.json`,
  manifest: "revisions.json",
  coverage: "coverage.json",
  inactiveMarkets: "inactive-markets.json",
  minuteCoverage: "minute-coverage.json",
  /** 分块某个修订的键：修订 1 就是基键本身。 */
  atRevision: (baseKey: string, chunkRevision: number) =>
    chunkRevision === 1 ? baseKey : baseKey.replace(/\.json$/, `.r${chunkRevision}.json`),
};

/** 时刻所在的 UTC 月份（`YYYY-MM`）。 */
export function monthOf(at: number): string {
  const date = new Date(at);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** `[from, to)` 覆盖到的 UTC 月份（`YYYY-MM`）。 */
export function monthsBetween(from: number, to: number): string[] {
  if (!(to > from)) return [];
  const months: string[] = [];
  const start = new Date(from);
  let year = start.getUTCFullYear();
  let month = start.getUTCMonth();
  while (Date.UTC(year, month, 1) < to) {
    months.push(`${year}-${String(month + 1).padStart(2, "0")}`);
    month += 1;
    if (month === 12) {
      month = 0;
      year += 1;
    }
  }
  return months;
}

export async function readChunk<T>(
  source: ChunkSource,
  key: string,
  schema: z.ZodType<T>,
): Promise<T | null> {
  const raw = await source.get(key);
  if (raw === null || raw === undefined) return null;
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ArchiveFormatError(key);
  return parsed.data;
}

export async function readManifest(source: ChunkSource): Promise<RevisionManifest> {
  const manifest = await readChunk(source, archiveKeys.manifest, ManifestSchema);
  return manifest === null
    ? EMPTY_MANIFEST
    : { current: manifest.current, chunks: manifest.chunks };
}

/** 按视点（最新，或「≤ 某修订号」）读一个分块的修订；清单登记了更正修订、对象却不在 → 报错。 */
export async function readRevisionChunk<T extends { readonly revision: number }>(
  source: ChunkSource,
  manifest: RevisionManifest,
  baseKey: string,
  schema: z.ZodType<T>,
  options: ArchiveReadOptions | undefined,
): Promise<T | null> {
  const chunkRevision = chunkRevisionAsOf(manifest, baseKey, options?.asOfRevision);
  const key = archiveKeys.atRevision(baseKey, chunkRevision);
  const chunk = await readChunk(source, key, schema);
  if (chunk !== null && chunk.revision !== chunkRevision) throw new ArchiveFormatError(key);
  // 清单登记了更正修订、对象却不在：读到的就不是当时那份，宁可报错。
  if (chunk === null && chunkRevision !== 1) throw new ArchiveFormatError(key);
  return chunk;
}
