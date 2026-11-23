import type { MarketArchive } from "../../application/ports";
import { bucketStart } from "../../domain/archive/aggregation";
import { assetCtxMinuteStart } from "../../domain/archive/assetCtx";
import type { MarketMinuteRow, MarketMinuteSource } from "../../domain/archive/marketMinutes";
import { TIMEFRAME_MS } from "../../domain/value-objects/timeframe";
import {
  ArchiveFormatError,
  archiveKeys,
  AssetCtxChunkSchema,
  PredictedFundingChunkSchema,
  readChunk,
  type ChunkSource,
} from "./chunkFormat";

async function readHour(
  bucket: ChunkSource,
  series: MarketMinuteSource,
  coin: string,
  key: string,
) {
  const assetCtx = series === "assetCtx" ? await readChunk(bucket, key, AssetCtxChunkSchema) : null;
  const predicted =
    series === "predictedFunding"
      ? await readChunk(bucket, key, PredictedFundingChunkSchema)
      : null;
  const chunk = assetCtx ?? predicted;
  if (chunk === null) return [];
  const iso = new Date(chunk.hour).toISOString().slice(0, 13);
  if (
    chunk.coin !== coin ||
    chunk.revision !== 1 ||
    chunk.hour % TIMEFRAME_MS["1h"] !== 0 ||
    archiveKeys[series](coin, iso) !== key ||
    chunk.samples.some(
      ([at], index) =>
        at < chunk.hour ||
        at >= chunk.hour + TIMEFRAME_MS["1h"] ||
        at <= (chunk.samples[index - 1]?.[0] ?? -1) ||
        (series === "assetCtx" && at !== assetCtxMinuteStart(at)),
    )
  )
    throw new ArchiveFormatError(key);
  const rows: MarketMinuteRow[] = [];
  for (const sample of assetCtx?.samples ?? []) rows.push({ source: "assetCtx", sample });
  for (const sample of predicted?.samples ?? []) rows.push({ source: "predictedFunding", sample });
  return rows;
}

export function createMarketMinuteArchive(
  bucket: ChunkSource,
): Pick<MarketArchive, "marketMinutes" | "marketMinuteStart"> {
  return {
    async marketMinuteStart(coin, series) {
      const prefix =
        series === "assetCtx"
          ? `asset-ctx/${encodeURIComponent(coin)}/`
          : `predicted-fundings/${coin}/`;
      const key = await bucket.firstKey(prefix);
      if (key === null) return null;
      return (await readHour(bucket, series, coin, key))[0]?.sample[0] ?? null;
    },
    async marketMinutes(coin, series, minutes) {
      const hours = [...new Set([...minutes].map((minute) => bucketStart(minute, "1h")))];
      const rows = new Map<number, MarketMinuteRow>();
      let revision: number | null = null;
      // 只探所需收盘分钟所在的小时，高周期无需读中间的小时分块。
      for (let offset = 0; offset < hours.length; offset += 8) {
        const batch = await Promise.all(
          hours
            .slice(offset, offset + 8)
            .map((hour) =>
              readHour(
                bucket,
                series,
                coin,
                archiveKeys[series](coin, new Date(hour).toISOString().slice(0, 13)),
              ),
            ),
        );
        for (const row of batch.flat()) {
          revision = 1;
          const minute = assetCtxMinuteStart(row.sample[0]);
          if (minutes.has(minute)) rows.set(minute, row);
        }
      }
      return { rows: [...rows.values()], revision };
    },
  };
}
