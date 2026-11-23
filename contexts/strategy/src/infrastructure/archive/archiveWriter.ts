import type { ArchiveWriter } from "../../application/archive/ports";
import type { MarketCoverage } from "../../domain/archive/coverage";
import {
  chunkRevisionAsOf,
  recordCorrection,
  type RevisionManifest,
} from "../../domain/archive/revisions";
import type { ArchiveCandle, FundingRate, MarketSpec } from "../../domain/value-objects/marketData";
import { isArchivedTimeframe, type ArchivedTimeframe } from "../../domain/value-objects/timeframe";
import {
  ArchiveFormatError,
  archiveKeys,
  CandleChunkSchema,
  candleRow,
  FundingChunkSchema,
  marketChunkBody,
  MarketChunkSchema,
  monthOf,
  readChunk,
  readManifest,
  type CandleChunk,
  type ChunkBucket,
  type CoverageIndex,
  type FundingChunk,
  type MinuteCoverageIndex,
} from "./chunkFormat";

// 行情归档的写入（spec §6「只追加；更正数据时生成新的数据修订号」，规则见 domain/archive/revisions.ts）：
// - 追加：只写到分块的最新修订上，且只收比块内最后一行更晚的行——已有的行一个字不改，过去的月份收齐后自然不再变。
// - 更正：涉及的分块整体另存为新修订（新键），**先写分块、后写清单**，读者永远不会看到指向不存在对象的清单。
// 只有生产环境的采集 DO 写（单例，串行），故清单在一个写端实例内缓存；staging 只读同一个桶。

type FundingRow = FundingChunk["rates"][number];

function groupBy<T extends { readonly time: number }>(
  rows: readonly T[],
  keyOf: (time: number) => string,
): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row.time);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return groups;
}

function groupByMonth<T extends { readonly time: number }>(rows: readonly T[]): Map<string, T[]> {
  return groupBy(rows, monthOf);
}

function assertAscending(key: string, times: readonly number[]): void {
  let previous = -1;
  for (const time of times) {
    if (time <= previous) throw new ArchiveFormatError(key);
    previous = time;
  }
}

const fundingRow = ({ time, rate, premium }: FundingRate): FundingRow =>
  premium === undefined ? [time, rate] : [time, rate, premium];

function replaceRows<Row extends readonly [number, ...unknown[]]>(
  previous: readonly Row[],
  fresh: readonly Row[],
): Row[] {
  const byTime = new Map(previous.map((row) => [row[0], row]));
  for (const row of fresh) byTime.set(row[0], row);
  return [...byTime.values()].sort((a, b) => a[0] - b[0]);
}

export function createArchiveWriter(bucket: ChunkBucket): ArchiveWriter {
  let manifestCache: RevisionManifest | null = null;
  const manifest = async () => (manifestCache ??= await readManifest(bucket));

  async function latestCandleChunk(
    coin: string,
    interval: ArchivedTimeframe,
    month: string,
  ): Promise<{ key: string; chunk: CandleChunk }> {
    const baseKey = archiveKeys.candles(coin, interval, month);
    const revision = chunkRevisionAsOf(await manifest(), baseKey);
    const key = archiveKeys.atRevision(baseKey, revision);
    const existing = await readChunk(bucket, key, CandleChunkSchema);
    if (existing === null && revision !== 1) throw new ArchiveFormatError(key);
    return {
      key,
      chunk: existing ?? { v: 1, coin, interval, month, revision, candles: [] },
    };
  }

  async function latestFundingChunk(coin: string, month: string) {
    const baseKey = archiveKeys.funding(coin, month);
    const revision = chunkRevisionAsOf(await manifest(), baseKey);
    const key = archiveKeys.atRevision(baseKey, revision);
    const existing = await readChunk(bucket, key, FundingChunkSchema);
    if (existing === null && revision !== 1) throw new ArchiveFormatError(key);
    const chunk: FundingChunk = existing ?? { v: 1, coin, month, revision, rates: [] };
    return { key, chunk };
  }

  async function correct(
    baseKeys: readonly string[],
    write: (revision: number) => Promise<void>,
  ): Promise<number> {
    const next = recordCorrection(await manifest(), baseKeys);
    await write(next.revision);
    await bucket.put(archiveKeys.manifest, {
      v: 1,
      current: next.manifest.current,
      chunks: next.manifest.chunks,
    });
    manifestCache = next.manifest;
    return next.revision;
  }

  return {
    async appendCandles(coin, interval, rows) {
      let appended = 0;
      for (const [month, group] of groupByMonth(rows)) {
        const { key, chunk } = await latestCandleChunk(coin, interval, month);
        const last = chunk.candles.at(-1)?.[0] ?? -1;
        const fresh = group.filter((candle) => candle.time > last).map(candleRow);
        if (fresh.length === 0) continue;
        const candles = [...chunk.candles, ...fresh];
        assertAscending(
          key,
          candles.map(([time]) => time),
        );
        if (
          chunk.candles.length > 0 &&
          fresh.some((row) => row[6] !== undefined) &&
          chunk.candles.every((row) => row[6] === undefined)
        ) {
          const baseKey = archiveKeys.candles(coin, interval, month);
          await correct([baseKey], (revision) =>
            bucket.put(archiveKeys.atRevision(baseKey, revision), { ...chunk, revision, candles }),
          );
        } else {
          await bucket.put(key, { ...chunk, candles });
        }
        appended += fresh.length;
      }
      return appended;
    },

    async appendFunding(coin, rows: readonly FundingRate[]) {
      let appended = 0;
      for (const [month, group] of groupByMonth(rows)) {
        const { key, chunk } = await latestFundingChunk(coin, month);
        const last = chunk.rates.at(-1)?.[0] ?? -1;
        const fresh = group.filter((rate) => rate.time > last).map(fundingRow);
        if (fresh.length === 0) continue;
        const rates = [...chunk.rates, ...fresh];
        assertAscending(
          key,
          rates.map(([time]) => time),
        );
        if (
          chunk.rates.length > 0 &&
          fresh.some((row) => row[2] !== undefined) &&
          chunk.rates.every((row) => row[2] === undefined)
        ) {
          const baseKey = archiveKeys.funding(coin, month);
          await correct([baseKey], (revision) =>
            bucket.put(archiveKeys.atRevision(baseKey, revision), { ...chunk, revision, rates }),
          );
        } else {
          await bucket.put(key, { ...chunk, rates });
        }
        appended += fresh.length;
      }
      return appended;
    },

    async putMarket(market: MarketSpec) {
      const baseKey = archiveKeys.market(market.coin);
      const revision = chunkRevisionAsOf(await manifest(), baseKey);
      const existing = await readChunk(
        bucket,
        archiveKeys.atRevision(baseKey, revision),
        MarketChunkSchema,
      );
      const body = marketChunkBody(market);
      if (existing === null) {
        await bucket.put(baseKey, { ...body, revision: 1 });
        return "created";
      }
      // 分档缺失（SIGLA-1874 之前写下的修订）也算变了：补一个带分档的新修订。
      if (
        existing.szDecimals === body.szDecimals &&
        existing.maxLeverage === body.maxLeverage &&
        JSON.stringify(existing.marginTiers ?? null) === JSON.stringify(body.marginTiers)
      ) {
        return "unchanged";
      }
      await correct([baseKey], (next) =>
        bucket.put(archiveKeys.atRevision(baseKey, next), { ...body, revision: next }),
      );
      return "revised";
    },

    async correctCandles(coin, interval, rows) {
      const groups = groupByMonth(rows);
      const current = new Map<string, CandleChunk>();
      for (const month of groups.keys()) {
        current.set(month, (await latestCandleChunk(coin, interval, month)).chunk);
      }
      const baseKeys = [...groups.keys()].map((month) =>
        archiveKeys.candles(coin, interval, month),
      );
      return correct(baseKeys, async (revision) => {
        for (const [month, group] of groups) {
          const candles = replaceRows(current.get(month)?.candles ?? [], group.map(candleRow));
          const key = archiveKeys.atRevision(archiveKeys.candles(coin, interval, month), revision);
          const chunk: CandleChunk = { v: 1, coin, interval, month, revision, candles };
          await bucket.put(key, chunk);
        }
      });
    },

    async correctFunding(coin, rows) {
      const groups = groupByMonth(rows);
      const baseKeys = [...groups.keys()].map((month) => archiveKeys.funding(coin, month));
      return correct(baseKeys, async (revision) => {
        for (const [month, group] of groups) {
          const { chunk } = await latestFundingChunk(coin, month);
          const rates = replaceRows(chunk.rates, group.map(fundingRow));
          const key = archiveKeys.atRevision(archiveKeys.funding(coin, month), revision);
          await bucket.put(key, { ...chunk, revision, rates });
        }
      });
    },

    async writeCoverage(markets: readonly MarketCoverage[], updatedAt: number) {
      const index: CoverageIndex = {
        v: 1,
        updatedAt,
        markets: markets.map((market) => ({
          coin: market.coin,
          candles: Object.fromEntries(
            Object.entries(market.candles).filter(([interval]) => isArchivedTimeframe(interval)),
          ),
          funding: market.funding,
        })),
      };
      await Promise.all([
        bucket.put(archiveKeys.coverage, index),
        bucket.put(
          archiveKeys.inactiveMarkets,
          markets.filter((market) => market.active === false).map((market) => market.coin),
        ),
      ]);
      // 1m 另存一份（SIG-206）：`coverage.json` 的格式不变，旧版本照常读。
      const minutes: MinuteCoverageIndex = {
        v: 1,
        updatedAt,
        markets: markets.flatMap(({ coin, candles }) =>
          candles["1m"] === undefined ? [] : [{ coin, ...candles["1m"] }],
        ),
      };
      if (minutes.markets.length > 0) await bucket.put(archiveKeys.minuteCoverage, minutes);
    },
  };
}
