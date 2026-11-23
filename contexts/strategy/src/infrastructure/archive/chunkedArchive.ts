import type { ArchiveCoverageReader } from "../../application/archive/ports";
import type { ArchiveEntry, ArchiveSlice, MarketArchive } from "../../application/ports";
import type { ArchiveCandle, FundingRate, MarketSpec } from "../../domain/value-objects/marketData";
import { isMinuteTimeframe } from "../../domain/value-objects/timeframe";
import {
  archiveKeys,
  CandleChunkSchema,
  CoverageIndexSchema,
  FundingChunkSchema,
  InactiveMarketsSchema,
  MarketChunkSchema,
  marketSpecOf,
  monthsBetween,
  readChunk,
  readManifest,
  readRevisionChunk,
  type ChunkSource,
} from "./chunkFormat";
import { createMarketMinuteArchive } from "./marketMinutes";
import { readMinuteCoverage, readMinuteTimeframe } from "./minuteArchive";

// 行情归档的读取（spec §6）：分块格式见 `chunkFormat.ts`。分块从哪来由 `ChunkSource` 决定：生产 / staging 是同一个 R2 桶
//（apps/strategy 注入），测试用打包的样例分块。每次读先取修订清单，按视点（最新，或「≤ 某修订号」）选每块的修订。
// 判断周期 1m / 5m 读连续 1m 归档的小时块（`minuteArchive.ts`，SIG-206）。

function maxRevision(current: number | null, next: number): number {
  return current === null ? next : Math.max(current, next);
}

export function createChunkedArchive(source: ChunkSource): MarketArchive {
  return {
    ...createMarketMinuteArchive(source),
    async market(coinName, options): Promise<ArchiveEntry<MarketSpec> | null> {
      const manifest = await readManifest(source);
      const chunk = await readRevisionChunk(
        source,
        manifest,
        archiveKeys.market(coinName),
        MarketChunkSchema,
        options,
      );
      return chunk === null ? null : { value: marketSpecOf(chunk), revision: chunk.revision };
    },

    async candles(coinName, interval, from, to, options): Promise<ArchiveSlice<ArchiveCandle>> {
      // 1m / 5m 由连续 1m 归档的小时块读出（SIG-206）。
      if (isMinuteTimeframe(interval)) {
        return readMinuteTimeframe(source, coinName, interval, from, to, options);
      }
      const manifest = await readManifest(source);
      const rows: ArchiveCandle[] = [];
      let dataRevision: number | null = null;
      for (const month of monthsBetween(from, to)) {
        const baseKey = archiveKeys.candles(coinName, interval, month);
        const chunk = await readRevisionChunk(
          source,
          manifest,
          baseKey,
          CandleChunkSchema,
          options,
        );
        if (chunk === null) continue;
        dataRevision = maxRevision(dataRevision, chunk.revision);
        for (const [time, open, high, low, close, volume, n] of chunk.candles) {
          if (time >= from && time < to)
            rows.push({ time, open, high, low, close, volume, ...(n === undefined ? {} : { n }) });
        }
      }
      return { rows, revision: dataRevision };
    },

    async funding(coinName, from, to, options): Promise<ArchiveSlice<FundingRate>> {
      const manifest = await readManifest(source);
      const rows: FundingRate[] = [];
      let dataRevision: number | null = null;
      for (const month of monthsBetween(from, to)) {
        const baseKey = archiveKeys.funding(coinName, month);
        const chunk = await readRevisionChunk(
          source,
          manifest,
          baseKey,
          FundingChunkSchema,
          options,
        );
        if (chunk === null) continue;
        dataRevision = maxRevision(dataRevision, chunk.revision);
        for (const [time, rate, premium] of chunk.rates) {
          if (time >= from && time < to)
            rows.push({ time, rate, ...(premium === undefined ? {} : { premium }) });
        }
      }
      return { rows, revision: dataRevision };
    },
  };
}

/** 可回测区间的读端：覆盖范围索引由生产采集写，staging 读同一份。 */
export function createArchiveCoverageReader(source: ChunkSource): ArchiveCoverageReader {
  return {
    async market(coinName, options) {
      const [index, inactive, minutes] = await Promise.all([
        readChunk(source, archiveKeys.coverage, CoverageIndexSchema),
        options?.includeInactive === true
          ? readChunk(source, archiveKeys.inactiveMarkets, InactiveMarketsSchema)
          : null,
        readMinuteCoverage(source, coinName),
      ]);
      const found = index?.markets.find((market) => market.coin === coinName) ?? null;
      // 1m 的范围另存（SIG-206），合进同一份覆盖范围
      const market =
        minutes === null
          ? found
          : {
              coin: coinName,
              candles: { ...found?.candles, "1m": minutes },
              funding: found?.funding ?? null,
            };
      if (market === null) return null;
      return inactive?.includes(coinName) === true ? { ...market, active: false } : market;
    },
  };
}
