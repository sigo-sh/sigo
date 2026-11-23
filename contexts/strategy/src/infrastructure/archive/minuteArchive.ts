import type { ArchiveReadOptions, ArchiveSlice } from "../../application/ports";
import { bucketStart } from "../../domain/archive/aggregation";
import type { TimeRange } from "../../domain/archive/coverage";
import { minuteBars, minuteSpanOf } from "../../domain/archive/minuteBars";
import type { ArchiveCandle } from "../../domain/value-objects/marketData";
import { TIMEFRAME_MS, type MinuteTimeframe } from "../../domain/value-objects/timeframe";
import {
  ArchiveFormatError,
  archiveKeys,
  candleRow,
  MinuteCoverageIndexSchema,
  MinuteHourChunkSchema,
  readChunk,
  readManifest,
  readRevisionChunk,
  type ChunkSource,
  type MinuteHourChunk,
} from "./chunkFormat";

/** 同时读几个小时块：5m 部署预热要约 420 个小时块，一个一个读太慢；也别一次全发出去（子请求与并发上限）。 */
const HOUR_READ_CONCURRENCY = 16;

export function minuteHourChunk(
  coin: string,
  hour: number,
  rows: readonly ArchiveCandle[],
): { key: string; value: MinuteHourChunk } {
  return {
    key: archiveKeys.minuteHour(coin, hour),
    value: { v: 1, coin, hour, interval: "1m", revision: 1, candles: rows.map(candleRow) },
  };
}

/** 1m 归档独立于策略判断周期；读取和长周期一样按修订号钉住分块。 */
export function createMinuteArchive(source: ChunkSource) {
  return {
    async candles(
      coin: string,
      from: number,
      to: number,
      options?: ArchiveReadOptions,
    ): Promise<ArchiveSlice<ArchiveCandle>> {
      if (to <= from) return { rows: [], revision: null };
      const manifest = await readManifest(source);
      const hours: number[] = [];
      for (let hour = bucketStart(from, "1h"); hour < to; hour += TIMEFRAME_MS["1h"]) {
        hours.push(hour);
      }
      const chunks: (MinuteHourChunk | null)[] = [];
      for (let offset = 0; offset < hours.length; offset += HOUR_READ_CONCURRENCY) {
        const batch = hours.slice(offset, offset + HOUR_READ_CONCURRENCY);
        chunks.push(
          ...(await Promise.all(
            batch.map(async (hour) => {
              const key = archiveKeys.minuteHour(coin, hour);
              const chunk = await readRevisionChunk(
                source,
                manifest,
                key,
                MinuteHourChunkSchema,
                options,
              );
              if (chunk !== null && (chunk.coin !== coin || chunk.hour !== hour)) {
                throw new ArchiveFormatError(key);
              }
              return chunk;
            }),
          )),
        );
      }
      const rows: ArchiveCandle[] = [];
      let revision: number | null = null;
      for (const chunk of chunks) {
        if (chunk === null) continue;
        revision = Math.max(revision ?? 1, chunk.revision);
        for (const [time, open, high, low, close, volume, n] of chunk.candles) {
          if (time >= from && time < to)
            rows.push({ time, open, high, low, close, volume, ...(n === undefined ? {} : { n }) });
        }
      }
      return { rows, revision };
    },
  };
}

/** 某币连续 1m 已写进 R2 的范围（`minute-coverage.json`，SIG-206）；没有 → null。 */
export async function readMinuteCoverage(
  source: ChunkSource,
  coin: string,
): Promise<TimeRange | null> {
  const index = await readChunk(source, archiveKeys.minuteCoverage, MinuteCoverageIndexSchema);
  const market = index?.markets.find((item) => item.coin === coin);
  return market === undefined ? null : { from: market.from, to: market.to };
}

/**
 * 判断周期 1m / 5m 的 K 线（SIG-206）：开盘在 `[from, to)` 内的，由连续 1m 归档读出（5m 由齐全的五根 1m 聚合）。先按 1m
 * 覆盖索引里该币的区间截一下——归档里没有的小时不去逐个探；索引里没有该币就是没有数据。
 */
export async function readMinuteTimeframe(
  source: ChunkSource,
  coin: string,
  interval: MinuteTimeframe,
  from: number,
  to: number,
  options?: ArchiveReadOptions,
): Promise<ArchiveSlice<ArchiveCandle>> {
  const covered = await readMinuteCoverage(source, coin);
  if (covered === null) return { rows: [], revision: null };
  const span = minuteSpanOf(interval, from, to);
  const minutes = await createMinuteArchive(source).candles(
    coin,
    Math.max(span.from, covered.from),
    Math.min(span.to, covered.to),
    options,
  );
  return { rows: minuteBars(minutes.rows, interval, from, to), revision: minutes.revision };
}
