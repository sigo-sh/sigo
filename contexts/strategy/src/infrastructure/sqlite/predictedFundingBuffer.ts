import type { PredictedFundingBuffer } from "../../application/archive/predictedFunding";
import { bucketStart } from "../../domain/archive/aggregation";
import type { PredictedFundingSample } from "../../domain/archive/marketMinutes";
import type {
  PredictedFundingMarket,
  PredictedFundingVenue,
} from "../../domain/archive/predictedFunding";
import { TIMEFRAME_MS } from "../../domain/value-objects/timeframe";
import {
  archiveKeys,
  PredictedFundingChunkSchema,
  type PredictedFundingChunk,
} from "../archive/chunkFormat";

interface KvStorage {
  get<T>(key: string): T | undefined;
  list<T>(options: {
    prefix: string;
    start?: string;
    end?: string;
    limit?: number;
  }): Iterable<[string, T]>;
  put<T>(key: string, value: T): void;
  delete(key: string): boolean;
}

export interface PredictedFundingStorage {
  readonly kv: KvStorage;
  transactionSync<T>(callback: () => T): T;
}

interface Sample {
  readonly at: number;
  readonly markets: readonly PredictedFundingMarket[];
}

const PROGRESS = "predicted-funding:progress";
const SAMPLES = "predicted-funding:samples:";
const PENDING = "predicted-funding:pending:";

function isoHour(at: number): string {
  return new Date(at).toISOString().slice(0, 13);
}

/** 同步 KV API 用的是 DO 自己的 SQLite，可在同一事务里把分钟快照换成待落盘分块。 */
export function createSqlitePredictedFundingBuffer(
  storage: PredictedFundingStorage,
): PredictedFundingBuffer {
  const { kv } = storage;
  return {
    progress: () => kv.get(PROGRESS),
    saveProgress: (progress) => kv.put(PROGRESS, progress),
    saveSample(at, markets) {
      kv.put(`${SAMPLES}${new Date(at).toISOString()}`, { at, markets });
    },
    recent(coin, from, to) {
      const rows: PredictedFundingSample[] = [];
      for (let hour = bucketStart(from, "1h"); hour < to; hour += TIMEFRAME_MS["1h"]) {
        const hourKey = isoHour(hour);
        const pending = kv.get<{ value: PredictedFundingChunk }>(`${PENDING}${hourKey}/${coin}`);
        if (pending !== undefined) rows.push(...pending.value.samples);
      }
      // 已封块的币留在待写队列，尚未封块的只反序列化所需时间段的快照。
      for (const [, sample] of kv.list<Sample>({
        prefix: SAMPLES,
        start: SAMPLES + new Date(from).toISOString(),
        end: SAMPLES + new Date(to).toISOString(),
      })) {
        const market = sample.markets.find(([name]) => name === coin);
        if (market !== undefined) rows.push([sample.at, market[1]]);
      }
      return rows.filter(([at]) => at >= from && at < to);
    },
    sealOldestHour(before) {
      const [oldest] = kv.list<Sample>({
        prefix: SAMPLES,
        end: SAMPLES + isoHour(before),
        limit: 1,
      });
      if (oldest === undefined) return;
      const hour = bucketStart(oldest[1].at, "1h");
      const hourKey = isoHour(hour);
      const snapshots = [...kv.list<Sample>({ prefix: SAMPLES + hourKey })];
      const coins = new Map<string, [number, readonly PredictedFundingVenue[]][]>();
      for (const [, sample] of snapshots) {
        for (const [coin, venues] of sample.markets) {
          const rows = coins.get(coin) ?? [];
          rows.push([sample.at, venues]);
          coins.set(coin, rows);
        }
      }
      storage.transactionSync(() => {
        for (const [coin, samples] of coins) {
          const value = PredictedFundingChunkSchema.parse({
            v: 1,
            coin,
            hour,
            revision: 1,
            samples,
          });
          kv.put(`${PENDING}${hourKey}/${coin}`, {
            key: archiveKeys.predictedFunding(coin, hourKey),
            value,
          });
        }
        for (const [key] of snapshots) kv.delete(key);
      });
    },
    pendingChunks(limit) {
      return Array.from(
        kv.list<{ key: string; value: unknown }>({ prefix: PENDING, limit }),
        ([id, chunk]) => ({ id, ...chunk }),
      );
    },
    acknowledgeChunk: (id) => {
      kv.delete(id);
    },
  };
}
