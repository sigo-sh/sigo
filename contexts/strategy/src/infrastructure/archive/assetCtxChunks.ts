import type { AssetCtxArchiveWriter } from "../../application/archive/assetCtxCollector";
import type { AssetCtxSample } from "../../domain/archive/assetCtx";
import { archiveKeys } from "./chunkFormat";

interface AssetCtxChunk {
  readonly v: 1;
  readonly revision: 1;
  readonly coin: string;
  readonly hour: number;
  /** 按 UTC 分钟开盘时间升序；该值在分钟收盘后才可用。 */
  readonly samples: readonly AssetCtxSample[];
}

/** 每批最多等 6 个 R2 操作，给同拍其他采集留出连接。 */
const WRITE_CONCURRENCY = 6;

export function createAssetCtxArchiveWriter(
  putNewChunk: (key: string, value: unknown) => Promise<void>,
): AssetCtxArchiveWriter {
  return {
    async writeHour(hour, rowsByCoin) {
      const prefix = new Date(hour).toISOString().slice(0, 13);
      const coins = [...rowsByCoin];
      for (let offset = 0; offset < coins.length; offset += WRITE_CONCURRENCY) {
        const batch = coins.slice(offset, offset + WRITE_CONCURRENCY);
        const results = await Promise.allSettled(
          batch.map(([coin, samples]) => {
            const key = archiveKeys.assetCtx(coin, prefix);
            const chunk: AssetCtxChunk = { v: 1, revision: 1, coin, hour, samples };
            return putNewChunk(key, chunk);
          }),
        );
        for (const result of results) if (result.status === "rejected") throw result.reason;
      }
    },
  };
}
