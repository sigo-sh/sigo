import { bucketStart } from "../../domain/archive/aggregation";
import {
  ASSET_CTX_MINUTE_MS,
  assetCtxMinuteStart,
  longestMissingAssetCtxRun,
  type AssetCtxSample,
  type AssetCtxValues,
  type CoinAssetCtx,
} from "../../domain/archive/assetCtx";
import { JOB_PRIORITY } from "../../domain/archive/collectionJobs";
import { TIMEFRAME_MS } from "../../domain/value-objects/timeframe";
import type { CollectorStateRepository } from "./ports";

const HOUR_MS = TIMEFRAME_MS["1h"];

export interface AssetCtxRepository {
  start(at: number): void;
  startedAt(): number;
  universe(): readonly (string | null)[] | null;
  saveUniverse(coins: readonly (string | null)[]): void;
  saveMinute(time: number, samples: readonly CoinAssetCtx[]): void;
  oldestPending(): number | null;
  pending(from: number, to: number): { time: number; samples: readonly CoinAssetCtx[] }[];
  finishHour(from: number, to: number, archivedAt: number): void;
  minutes(from: number, to: number): number[];
  prune(before: number): void;
}

export interface AssetCtxArchiveWriter {
  writeHour(
    hour: number,
    rowsByCoin: ReadonlyMap<string, readonly AssetCtxSample[]>,
  ): Promise<void>;
}

interface AssetCtxCollectorDeps {
  readonly state: AssetCtxRepository;
  readonly writer: AssetCtxArchiveWriter;
  readonly now: () => number;
}

/** 主 DEX 全量推送只带资产下标。收到完整帧就覆盖当前分钟的候选；已完成小时按币封存。 */
export class AssetCtxCollector {
  private readonly deps: AssetCtxCollectorDeps;
  private universe: readonly (string | null)[] | null;
  private observedLength: number | null = null;
  private nextRefreshAt = 0;

  constructor(deps: AssetCtxCollectorDeps) {
    this.deps = deps;
    deps.state.start(deps.now());
    this.universe = deps.state.universe();
  }

  setUniverse(coins: readonly (string | null)[]): void {
    this.deps.state.saveUniverse(coins);
    this.universe = coins;
  }

  /** 元数据为空或长度错位时，走现有 meta 任务与 HL 权重账；每分钟最多要求一次。 */
  requestUniverse(queue: Pick<CollectorStateRepository, "enqueue">): void {
    if (this.observedLength === null || this.observedLength === this.universe?.length) return;
    const now = this.deps.now();
    if (now < this.nextRefreshAt) return;
    this.nextRefreshAt = now + ASSET_CTX_MINUTE_MS;
    queue.enqueue([{ job: { kind: "universe" }, priority: JOB_PRIORITY.universe, dueAt: now }], {
      keepExisting: true,
    });
  }

  record(frame: readonly (AssetCtxValues | null)[]): void {
    this.observedLength = frame.length;
    if (this.universe === null || this.universe.length !== frame.length) return;
    const samples: CoinAssetCtx[] = [];
    for (const [index, coin] of this.universe.entries()) {
      if (coin === null) continue;
      const values = frame[index];
      if (values == null) return;
      samples.push([coin, ...values]);
    }
    if (samples.length > 0) {
      this.deps.state.saveMinute(assetCtxMinuteStart(this.deps.now()), samples);
    }
  }

  recent(coin: string, from: number, to: number): AssetCtxSample[] {
    return this.deps.state.pending(from, to).flatMap(({ time, samples }) => {
      const row = samples.find(([name]) => name === coin);
      if (row === undefined) return [];
      const [, ...values] = row;
      return [[time, ...values]];
    });
  }

  /** 一拍只封存最老的一个已结束小时；R2 全部成功后才认账，失败由 alarm 重试。 */
  async flush(): Promise<void> {
    const { state, writer, now } = this.deps;
    const currentHour = bucketStart(now(), "1h");
    const oldest = state.oldestPending();
    if (oldest === null || oldest >= currentHour) return;
    const hour = bucketStart(oldest, "1h");
    const rowsByCoin = new Map<string, AssetCtxSample[]>();
    for (const { time, samples } of state.pending(hour, hour + HOUR_MS)) {
      for (const [coin, ...values] of samples) {
        const rows = rowsByCoin.get(coin) ?? [];
        rows.push([time, ...values]);
        rowsByCoin.set(coin, rows);
      }
    }
    await writer.writeHour(hour, rowsByCoin);
    state.finishHour(hour, hour + HOUR_MS, now());
    state.prune(currentHour - HOUR_MS);
  }

  stalledMs(now: number): number {
    const { state } = this.deps;
    const minute = assetCtxMinuteStart(now);
    const from = Math.max(minute - HOUR_MS, assetCtxMinuteStart(state.startedAt()));
    const missingMs = longestMissingAssetCtxRun(from, minute, state.minutes(from, minute));
    const oldest = state.oldestPending();
    const pendingMs = oldest === null ? 0 : now - (bucketStart(oldest, "1h") + HOUR_MS);
    return Math.max(missingMs, pendingMs);
  }
}
