import { createInfoClientOver, NetworkConfig } from "@sigla/shared-kernel/server";

import { weightShares, type WeightShares } from "../../../domain/archive/throttle";
import { singleMarginTier } from "../../../domain/value-objects/marketData";
import { TIMEFRAME_MS } from "../../../domain/value-objects/timeframe";
import { createArchiveWriter } from "../../../infrastructure/archive/archiveWriter";
import { createChunkedArchive } from "../../../infrastructure/archive/chunkedArchive";
import { minuteHourChunk } from "../../../infrastructure/archive/minuteArchive";
import { createHlMarketData } from "../../../infrastructure/hyperliquid/hlMarketData";
import { createNodeSqliteStorage } from "../../../infrastructure/sqlite/__fixtures__/nodeSqliteStorage";
import { ARCHIVE_COLLECTOR_SCHEMA_MIGRATIONS } from "../../../infrastructure/sqlite/collectorMigrations";
import { createSqliteCollectorRepository } from "../../../infrastructure/sqlite/collectorRepository";
import { migrateStrategySchema } from "../../../infrastructure/sqlite/migrate";
import { createSqliteMinuteArchive } from "../../../infrastructure/sqlite/minuteArchiveRepository";
import { createSqlitePredictedFundingBuffer } from "../../../infrastructure/sqlite/predictedFundingBuffer";
import { FakeHyperliquidInfo, type FakeHyperliquidOptions } from "../../../testing/fakeHyperliquid";
import { createMemoryChunkBucket } from "../../../testing/memoryChunkBucket";
import type { AssetCtxCollector } from "../assetCtxCollector";
import { drainCollection, scheduleCollection, type CollectorDeps } from "../collector";
import {
  captureMinuteStream,
  minuteArchiveCoverage,
  runMinuteCollection,
} from "../minuteCollector";
import type { CandleStreamPort } from "../ports";
import { runPredictedFundingTick } from "../predictedFunding";
import { predictedFundingTestStorage } from "./predictedFundingTestStorage";

// 采集用例的测试装配：真 SQLite（node:sqlite）+ 内存 R2 + 预录 HL 替身（经 kernel 的 SDK InfoClient 发请求）+ 手拨时钟。
// `tick` 模拟 Cron，`drain` 模拟采集 DO 的 alarm：按用例返回的下次唤醒时刻拨钟，直到队空或越过给定时刻。

export function createCollectorHarness(options: {
  readonly start: number;
  readonly fake?: FakeHyperliquidOptions;
  readonly weightPerMinute?: number;
}) {
  const storage = createNodeSqliteStorage();
  migrateStrategySchema(storage, ARCHIVE_COLLECTOR_SCHEMA_MIGRATIONS, () => new Date(0));
  const state = createSqliteCollectorRepository(storage.sql);
  const bucket = createMemoryChunkBucket();
  const putNewChunk = async (key: string, value: unknown) => {
    const existing = await bucket.get(key);
    if (existing === null) await bucket.put(key, value);
    else if (JSON.stringify(existing) !== JSON.stringify(value)) {
      throw new Error("immutable archive chunk already exists with different content");
    }
  };
  const buffer = createSqlitePredictedFundingBuffer(predictedFundingTestStorage(storage));
  const fake = new FakeHyperliquidInfo(options.fake);
  const network = new NetworkConfig(null);
  network.lockNetwork("mainnet");
  const hl = createHlMarketData(createInfoClientOver(network, () => fake.transport));
  const archive = createChunkedArchive(bucket);
  const minuteBuffer = createSqliteMinuteArchive(storage);
  let clock = options.start;
  const harness = {
    fake,
    hl,
    minuteBuffer,
    predictedFundingBuffer: buffer,
    storage,
    bucket,
    putNewChunk,
    state,
    archive,
    deployed: [] as string[],
    weightPerMinute: options.weightPerMinute,
    /** 行情流（SIGLA-2268）；缺省没有，15m 全走 REST。 */
    stream: undefined as CandleStreamPort | undefined,
    assetCtx: undefined as AssetCtxCollector | undefined,
    minuteStream: { bars: () => null } as CandleStreamPort,
    get now() {
      return clock;
    },
    /** 每次唤醒各造一个写端（同采集 DO：修订清单只在一次唤醒内缓存）。 */
    deps(): CollectorDeps {
      return {
        hl,
        archive,
        writer: createArchiveWriter(bucket),
        state,
        deployed: { deployedCoins: () => Promise.resolve(harness.deployed) },
        minuteCoverage: () => minuteArchiveCoverage(minuteBuffer.states()),
        now: () => clock,
        ...(harness.weightPerMinute === undefined
          ? {}
          : { weightPerMinute: harness.weightPerMinute }),
        ...(harness.stream === undefined ? {} : { stream: harness.stream }),
        ...(harness.assetCtx === undefined ? {} : { assetCtx: harness.assetCtx }),
      };
    },
    async tick(scheduledTime: number) {
      clock = Math.max(clock, scheduledTime);
      await scheduleCollection(harness.deps(), scheduledTime);
    },
    /** 把钟拨到某时刻（只进不退）。 */
    at(time: number) {
      clock = Math.max(clock, time);
    },
    setMinuteMarkets(coins: readonly string[]) {
      state.syncMarkets(
        coins.map((coin) => ({
          coin,
          szDecimals: 2,
          maxLeverage: 10,
          marginTiers: singleMarginTier(10),
        })),
        clock,
      );
    },
    minuteTick(shares: WeightShares = weightShares("collector", false, true)) {
      captureMinuteStream({ buffer: minuteBuffer, state, stream: harness.minuteStream }, clock);
      return runMinuteCollection({
        hl,
        state,
        buffer: minuteBuffer,
        stream: harness.minuteStream,
        shares,
        now: () => clock,
        publish: ({ coin, hour, rows }) => {
          const { key, value } = minuteHourChunk(coin, hour, rows);
          return putNewChunk(key, value);
        },
      });
    },
    predictedFundingTick(shares: WeightShares = weightShares("collector", false, true)) {
      return runPredictedFundingTick({
        hl,
        state,
        buffer,
        shares,
        now: () => clock,
        putIfAbsent: putNewChunk,
      });
    },
    /** 跑一次唤醒（不拨钟）。 */
    drainOnce() {
      return drainCollection(harness.deps());
    },
    /** 反复唤醒直到队空，或下次唤醒晚于 `until`（缺省：下一轮 Cron 之前）。 */
    async drain(until = clock + TIMEFRAME_MS["15m"] - 1) {
      for (let wakes = 0; wakes < 10_000; wakes += 1) {
        const result = await drainCollection(harness.deps());
        if (result.nextWakeAt === null || result.nextWakeAt > until) return;
        clock = Math.max(clock, result.nextWakeAt);
      }
      throw new Error("collector did not settle");
    },
    /** 每 15 分钟一轮 Cron，从 `from` 跑到 `to`（含）。 */
    async runTicks(from: number, to: number, skip?: (tick: number) => boolean) {
      for (let tick = from; tick <= to; tick += TIMEFRAME_MS["15m"]) {
        if (skip?.(tick) === true) continue;
        await harness.tick(tick);
        await harness.drain();
      }
    },
  };
  return harness;
}
