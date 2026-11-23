import { bucketStart } from "../../domain/archive/aggregation";
import type { DeploymentNotice } from "../../domain/deployment/notices";
import { USER_PROVENANCE } from "../../domain/entities/strategy";
import type { ArchiveCandle } from "../../domain/value-objects/marketData";
import {
  isMinuteTimeframe,
  TIMEFRAME_MS,
  type Timeframe,
} from "../../domain/value-objects/timeframe";
import {
  createArchiveCoverageReader,
  createChunkedArchive,
} from "../../infrastructure/archive/chunkedArchive";
import {
  archiveKeys,
  CoverageIndexSchema,
  MarketChunkSchema,
} from "../../infrastructure/archive/chunkFormat";
import {
  SAMPLE_ARCHIVE_RANGE,
  SAMPLE_CHUNKS,
  SAMPLE_MINUTE_CHUNKS,
  SAMPLE_MINUTE_RANGE,
  sampleMinuteCoverageChunks,
} from "../../infrastructure/archive/sampleArchive";
import { createNodeSqliteStorage } from "../../infrastructure/sqlite/__fixtures__/nodeSqliteStorage";
import { createSqliteDeploymentRepository } from "../../infrastructure/sqlite/deploymentRepository";
import { migrateStrategySchema } from "../../infrastructure/sqlite/migrate";
import { STRATEGY_SCHEMA_MIGRATIONS } from "../../infrastructure/sqlite/migrations";
import { createSqliteStrategyRepository } from "../../infrastructure/sqlite/strategyRepository";
import {
  sampleCoverageIndex,
  SYNTHETIC_15M,
  syntheticFifteenMinuteChunks,
} from "../../testing/deploymentArchive";
import { createMemoryChunkBucket } from "../../testing/memoryChunkBucket";
import type { DeploymentReport } from "../archive/ports";
import { createDeploymentRunner, type DeploymentDeps } from "../deployments";
import type { RecentMarketMinutes, RecentMinutesPort, ScriptSandbox } from "../ports";
import {
  appendCompiledVersion,
  compileVersionSource,
  createRunConfig,
  createScript,
} from "../strategyScripts";
import { createInProcessSandbox } from "./inProcessSandbox";

// 模拟部署用例测试的装配（SIGLA-1877 / SIGLA-1879 / SIGLA-1878）：真 SQLite（node:sqlite）+ 样例行情归档（BTC 4h + 资金费，
// 2025 Q1）+ 覆盖范围索引（模拟采集进度）+ 合成的 15m 分块（停止时取价）+ 进程内沙箱替身 + 通知收件箱 + 报给采集 DO 的部署
// 情况 + 所有者最近活跃时间 + 手拨时钟。

export const H4 = TIMEFRAME_MS["4h"];
/** 2025-03-01 02:00 UTC 启动：最后一根收盘的 4h 是 02-28 20:00 那根（收在 03-01 00:00）。 */
export const START = Date.UTC(2025, 2, 1, 2);
export const LAST_WARM_BAR = Date.UTC(2025, 1, 28, 20);
/** 预热的根数：样例从 2025-01-01 起，到 03-01 00:00 收盘为止。 */
export const WARM_BARS = (LAST_WARM_BAR + H4 - SAMPLE_ARCHIVE_RANGE.from) / H4;

/** 第 k 根交易的 K 线（k = 1 是启动后第一根）收盘之后 10 秒。 */
export const afterClose = (k: number) => LAST_WARM_BAR + (k + 1) * H4 + 10_000;

/** 第 `WARM_BARS + 1` 根（启动后第一根交易的 K 线）开多，`+ 3` 平掉；预热期第 100 根也发一张（应被丢弃）。 */
export function countingSource(extra = ""): string {
  return [
    `const warm = ${WARM_BARS};`,
    "const n = (typeof state.n === 'number' ? state.n : 0) + 1;",
    "state.n = n;",
    "if (n === 100) strategy.entry('warm', 'long');",
    "if (n === warm + 1) strategy.entry('L', 'long', { qty: 50, reason: 'first live bar' });",
    "if (n === warm + 3) strategy.close('L');",
    extra,
  ].join("\n");
}

/** 沙箱替身外面包一层计数（推进一步 / 预热各调了几次）。 */
export function countingSandbox(inner: ScriptSandbox = createInProcessSandbox()) {
  const calls = { step: 0, warmup: 0 };
  const sandbox: ScriptSandbox = {
    ...inner,
    step: (request) => {
      calls.step += 1;
      return inner.step(request);
    },
    warmup: (request) => {
      calls.warmup += 1;
      return inner.warmup(request);
    },
  };
  return { sandbox, calls };
}

/** 1m / 5m 部署（SIG-206）：1m 样例当天 06:00:30 启动（预热到 05:59 那根）。 */
export const MINUTE_START = SAMPLE_MINUTE_RANGE.from + 6 * TIMEFRAME_MS["1h"] + 30_000;

/** 采集 DO 的 1m 缓冲替身：`now` 时已收盘满 5 秒的样例 1m（SIG-193 的收盘等待），记下每次被问的起点。 */
function sampleMinuteBuffer(now: () => number) {
  const minutes: ArchiveCandle[] = [];
  const calls: number[] = [];
  const ready = (async () => {
    const archive = createChunkedArchive(
      createMemoryChunkBucket(new Map([...SAMPLE_MINUTE_CHUNKS, ...sampleMinuteCoverageChunks()])),
    );
    const { from, to } = SAMPLE_MINUTE_RANGE;
    minutes.push(...(await archive.candles("BTC", "1m", from, to)).rows);
  })();
  const port: RecentMinutesPort & {
    readonly calls: number[];
    enabled: boolean;
    /** 缓冲里缺这一刻之前的（采集重启、staging 拉取窗口没盖到）。 */
    missingBefore: number;
    /** 缓冲里缺的分钟（开盘时刻）。 */
    readonly missing: Set<number>;
    /** 只给最近这么久的（staging 的拉取窗口）；不给 = 不限。 */
    windowMs: number | null;
  } = {
    calls,
    enabled: true,
    missingBefore: 0,
    missing: new Set(),
    windowMs: null,
    async recentMinutes(_coin, from) {
      await ready;
      calls.push(from);
      if (!port.enabled) return [];
      const through = bucketStart(now() - 5_000, "1m");
      const start = Math.max(
        from,
        port.missingBefore,
        port.windowMs === null ? 0 : through - port.windowMs,
      );
      return minutes.filter(
        (row) => row.time >= start && row.time < through && !port.missing.has(row.time),
      );
    },
  };
  return port;
}

export function createDeploymentHarness(
  options: {
    readonly sandbox?: ScriptSandbox;
    readonly observationCoin?: string;
    /** 判断周期（缺省 4h，样例 BTC 2025 Q1）；1m / 5m 用 1m 样例（BTC 2026-11-17），归档按小时封存、缓冲接尾巴。 */
    readonly interval?: Timeframe;
    /** 1m / 5m：`none` = 归档里还没有这个币的 1m（staging 现状，只有采集缓冲）。 */
    readonly minuteArchive?: "sealed" | "none";
    readonly recentMarketMinutes?: RecentMarketMinutes;
  } = {},
) {
  const interval = options.interval ?? "4h";
  const minute = isMinuteTimeframe(interval);
  const storage = createNodeSqliteStorage();
  migrateStrategySchema(storage, STRATEGY_SCHEMA_MIGRATIONS, () => new Date(0));
  const bucket = createMemoryChunkBucket(
    minute ? SAMPLE_MINUTE_CHUNKS : new Map([...SAMPLE_CHUNKS, ...syntheticFifteenMinuteChunks()]),
  );
  const { observationCoin } = options;
  if (observationCoin !== undefined) {
    const market = MarketChunkSchema.parse(SAMPLE_CHUNKS.get(archiveKeys.market("BTC")));
    bucket.overwrite(archiveKeys.market(observationCoin), { ...market, coin: observationCoin });
  }
  let observationActive = true;
  let clock = minute ? MINUTE_START : START;
  /**
   * 采集进度：4h 收录到 `through` 之前收盘的那根，资金费收录到 `fundingThrough` 之前。1m 只封存到 `through` 所在的整点
   *（SIG-193 按 UTC 小时写 R2），之后的在采集缓冲里。
   */
  const publish = (through: number, fundingThrough = through) => {
    if (minute) {
      const chunks = sampleMinuteCoverageChunks(bucketStart(through, "1h"), { fundingThrough });
      for (const [key, value] of chunks) bucket.overwrite(key, value);
      if (options.minuteArchive === "none") {
        bucket.overwrite(archiveKeys.minuteCoverage, { v: 1, updatedAt: through, markets: [] });
      }
      return;
    }
    const coverage = CoverageIndexSchema.parse(sampleCoverageIndex(through, { fundingThrough }));
    if (interval === "15m") {
      coverage.markets[0]!.candles["15m"] = {
        from: SYNTHETIC_15M.from,
        to: bucketStart(through, "15m"),
      };
    }
    if (observationCoin !== undefined) {
      coverage.markets.push({ ...coverage.markets[0]!, coin: observationCoin });
      bucket.overwrite(archiveKeys.inactiveMarkets, observationActive ? [] : [observationCoin]);
    }
    bucket.overwrite(archiveKeys.coverage, coverage);
  };
  publish(clock);
  const recentMinutes = minute ? sampleMinuteBuffer(() => clock) : undefined;
  const reports: DeploymentReport[] = [];
  const notices: DeploymentNotice[] = [];
  const owner = { lastSeenAt: clock as number | null, lookups: 0 };
  const deps: DeploymentDeps = {
    repository: createSqliteStrategyRepository(storage.sql),
    deployments: createSqliteDeploymentRepository(storage),
    archive: createChunkedArchive(bucket),
    coverage: createArchiveCoverageReader(bucket),
    ...(recentMinutes === undefined ? {} : { recentMinutes }),
    ...(options.recentMarketMinutes === undefined
      ? {}
      : { recentMarketMinutes: options.recentMarketMinutes }),
    sandbox: options.sandbox ?? createInProcessSandbox(),
    reporter: {
      report: (report) => {
        reports.push(report);
        return Promise.resolve();
      },
    },
    notifier: {
      notify: (batch) => {
        notices.push(...batch);
      },
    },
    ownerLastSeen: {
      lastSeenAt: () => {
        owner.lookups += 1;
        return Promise.resolve(owner.lastSeenAt);
      },
    },
    now: () => clock,
    newId: () => crypto.randomUUID(),
  };
  const script = createScript(deps, { name: "counting", description: "" });
  const version = (source: string, scriptId = script.id) => {
    const content = compileVersionSource({ source });
    if (!content.ok) throw new Error(JSON.stringify(content));
    return appendCompiledVersion(
      deps,
      scriptId,
      { ...content, origin: { kind: "user" } },
      USER_PROVENANCE,
    ).id;
  };
  const runConfig = createRunConfig(deps, script.id, {
    coin: "BTC",
    interval,
    leverage: 1,
    initialCapital: "50000",
    params: {},
    costs: { slippageBps: 0, hlFeeRate: "0" },
  });
  if (runConfig === null) throw new Error("run config not created");
  const runner = createDeploymentRunner(deps);
  return {
    bucket,
    storage,
    deps,
    runner,
    scriptId: script.id,
    runConfigId: runConfig.id,
    version,
    publish,
    recentMinutes,
    reports,
    notices,
    owner,
    retireObservationCoin: () => {
      observationActive = false;
    },
    at: (time: number) => {
      clock = time;
    },
    start: async (
      source = countingSource(),
      extra: { readonly capital?: string; readonly maxDrawdownPct?: string } = {},
    ) => {
      const result = await runner.start({
        versionId: version(source),
        runConfigId: runConfig.id,
        ...extra,
      });
      if (!result.ok) throw new Error(JSON.stringify(result));
      return result.deployment;
    },
    /** 走到某时刻、采集收录到那时，然后跑一次 alarm。 */
    advanceTo: async (time: number, fundingThrough = time) => {
      clock = time;
      publish(time, fundingThrough);
      await runner.advance();
    },
  };
}
