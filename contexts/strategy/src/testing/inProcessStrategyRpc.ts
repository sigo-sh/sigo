import { createRpcClient, type RpcContract } from "@sigla/contract-kit";

import {
  runScriptBacktest,
  saveScriptVersion,
  strategyOverview,
  strategyOverviews,
  type OverviewDeps,
} from "../application/authoring";
import { checkScriptDeployment, deploymentPreview } from "../application/authoringDeployments";
import {
  backtestDetails,
  createBacktestRunner,
  type BacktestDeps,
  type BacktestDetailsResult,
} from "../application/backtests";
import { locateObservationErrors } from "../application/observations/observationErrors";
import {
  CustomObservationRequestSchema,
  getCustomObservation,
  listCustomObservations,
  saveCustomObservation,
  SaveCustomObservationRequestSchema,
  updateStrategyObservations,
  UpdateStrategyObservationsRequestSchema,
  type ObservationLibraryDeps,
} from "../application/observations/observationLibrary";
import type { ScriptSandbox } from "../application/ports";
import {
  SaveScriptVersionRequestSchema,
  ScriptBacktestRequestSchema,
  ScriptDeploymentRequestSchema,
  type ScriptBacktestRequest,
} from "../application/requests";
import { parseWireRequest, type StrategyRpcPort } from "../application/strategyRpc";
import { strategyRpcContract, type StrategyRpcContractDescriptor } from "../contract/strategyRpc";
import { runBacktest } from "../domain/engine/backtest";
import { STRATEGY_GUIDE } from "../domain/guide/strategyGuide";
import { bindCompiledScript, locateCompiledError } from "../domain/script/compiledScript";
import { isMinuteTimeframe } from "../domain/value-objects/timeframe";
import {
  createArchiveCoverageReader,
  createChunkedArchive,
} from "../infrastructure/archive/chunkedArchive";
import { archiveKeys } from "../infrastructure/archive/chunkFormat";
import {
  SAMPLE_ARCHIVE_RANGE,
  SAMPLE_CHUNKS,
  SAMPLE_MINUTE_CHUNKS,
  SAMPLE_MINUTE_RANGE,
  sampleMinuteCoverageChunks,
} from "../infrastructure/archive/sampleArchive";
import { createBacktestDetailsStore } from "../infrastructure/backtests/backtestDetailsStore";
import { createSqliteDeploymentRepository } from "../infrastructure/sqlite/deploymentRepository";
import { migrateStrategySchema } from "../infrastructure/sqlite/migrate";
import { STRATEGY_SCHEMA_MIGRATIONS } from "../infrastructure/sqlite/migrations";
import type { StrategyStorage } from "../infrastructure/sqlite/sqlStorage";
import { createSqliteStrategyRepository } from "../infrastructure/sqlite/strategyRepository";
import { sampleCoverageIndex } from "./deploymentArchive";
import { createMemoryChunkBucket } from "./memoryChunkBucket";
import { syncSqliteStorage, type SyncSqliteDatabase } from "./syncSqliteStorage";

// 进程内的 `StrategyRpc`（SIGLA-1876）：给别的包的 node 测试 / 评测用（apps/bot 的 Bot eval：模型真写脚本、真校验、真跑引擎）。
// 用例、校验、引擎全是真的；存储是内存 SQLite，沙箱是进程内求值（不断网、不限 CPU——只给可信的测试环境）。
// 模拟部署（SIGLA-1880）只给检查与快照（建确认卡前的读）；启动 / 暂停 / 停止 / 换版本要沙箱预热与采集，这里不跑。实盘部署
// （SIGLA-2056）的检查按实盘没开回，快照照读。
// node 内建（`node:sqlite` / `node:vm`）由调用方注入：`@sigla/strategy/testing` 也被 workerd 集成测导入，本文件不能 import 它们。

/** 调用方注入的 node 内建。 */
export interface InProcessStrategyRuntime {
  /** `node:sqlite` 的 `DatabaseSync`。 */
  readonly openDatabase: () => SyncSqliteDatabase;
  /** `node:vm` 的 `runInThisContext`：带文件名求值转译产物（出错位置换算与沙箱同一套）。 */
  readonly evaluate: (code: string, fileName: string) => unknown;
  /** 新 id（缺省随机 UUID）。录放类评测要确定性的 id：结果进下一轮模型输入，随机 id 会让录像永远对不上。 */
  readonly newId?: () => string;
}

/**
 * 回测锁定 2025 Q1 样例区间，默认 BTC 4h。用例可指定样例分块和判断市场，运行配置里的杠杆、参数、成本照用。
 * 判断周期 1m / 5m（SIG-206）保留周期，落到 1m 样例（BTC 2026-11-17 一整天，`SAMPLE_MINUTE_RANGE`）。
 */
const SAMPLE_MARKET = { coin: "BTC", interval: "4h" } as const;

/** 缺省的样例分块：4h 样例 + 1m 样例（含 1m 的覆盖范围索引）。 */
const DEFAULT_CHUNKS: ReadonlyMap<string, unknown> = new Map([
  ...SAMPLE_CHUNKS,
  ...SAMPLE_MINUTE_CHUNKS,
  ...sampleMinuteCoverageChunks(),
  [archiveKeys.coverage, sampleCoverageIndex(SAMPLE_ARCHIVE_RANGE.to)],
]);

function evaluatingSandbox(evaluate: InProcessStrategyRuntime["evaluate"]): ScriptSandbox {
  const unsupported = () => Promise.reject(new Error("the in-process strategy RPC only backtests"));
  return {
    backtest({ bundle, versionId, input }) {
      const version = bundle.loadCode().find((item) => item.id === versionId);
      if (version === undefined) return Promise.reject(new Error(`unknown version ${versionId}`));
      const fileName = `versions/${versionId}.js`;
      const script = bindCompiledScript(
        evaluate(`(${version.compiled})`, fileName) as (...globals: unknown[]) => void,
      );
      return Promise.resolve(
        runBacktest({
          ...input,
          script,
          locateError: (error: unknown) => locateCompiledError(error, fileName),
        }),
      );
    },
    warmup: unsupported,
    step: unsupported,
  };
}

interface InProcessOwner {
  readonly storage: StrategyStorage;
  readonly deps: BacktestDeps;
  readonly run: ReturnType<typeof createBacktestRunner>;
  readonly overview: OverviewDeps;
  /** 观察点库用例要的：编写入口的依赖 + 在跑的部署（「被谁用」）。 */
  readonly library: BacktestDeps & ObservationLibraryDeps;
}

interface InProcessStrategyRpc extends StrategyRpcPort {
  /** 与 HTTP 详情读取同一份结果；测试可以逐字节比较回测明细。 */
  getBacktestDetails(ownerId: string, backtestId: string): Promise<BacktestDetailsResult>;
}

/** 进程内没有调用方的 trace。 */
const NO_TRACE = { sentryTrace: "", baggage: "" };

/**
 * 测试替身的 `StrategyRpcPort`：实现方按 `RpcContract` 写（回领域值），出参照真 service binding 那样过一遍契约（宽松解析）。
 * 别的包的测试（apps/bot 的 strategy tool）用它造假的 strategy Worker。
 */
export function strategyRpcClientOf(
  impl: RpcContract<StrategyRpcContractDescriptor>,
): StrategyRpcPort {
  return createRpcClient(impl, strategyRpcContract, { trace: () => NO_TRACE });
}

export function createInProcessStrategyRpc(
  runtime: InProcessStrategyRuntime,
  chunks: ReadonlyMap<string, unknown> = DEFAULT_CHUNKS,
  market: Pick<ScriptBacktestRequest["config"], "coin" | "interval"> = SAMPLE_MARKET,
): InProcessStrategyRpc {
  const bucket = createMemoryChunkBucket(chunks);
  const coverage = createArchiveCoverageReader(bucket);
  const owners = new Map<string, InProcessOwner>();
  const owner = (ownerId: string) => {
    const existing = owners.get(ownerId);
    if (existing !== undefined) return existing;
    const storage = syncSqliteStorage(runtime.openDatabase());
    migrateStrategySchema(storage, STRATEGY_SCHEMA_MIGRATIONS, () => new Date(0));
    const repository = createSqliteStrategyRepository(storage.sql);
    const deps: BacktestDeps = {
      repository,
      archive: createChunkedArchive(bucket),
      detailsStore: createBacktestDetailsStore(createMemoryChunkBucket()),
      sandbox: locateObservationErrors(evaluatingSandbox(runtime.evaluate), repository),
      now: () => SAMPLE_ARCHIVE_RANGE.to,
      newId: runtime.newId ?? (() => crypto.randomUUID()),
    };
    const deployments = createSqliteDeploymentRepository(storage);
    const created: InProcessOwner = {
      storage,
      deps,
      run: createBacktestRunner(deps),
      overview: { repository, deployments },
      library: { ...deps, deployments },
    };
    owners.set(ownerId, created);
    return created;
  };

  const wire = strategyRpcContract.methods;
  const notRunning = () =>
    Promise.reject(new Error("the in-process strategy RPC does not run paper deployments"));

  // 用例结果先过一遍契约出参（同真 service binding：宽松解析、剥掉契约外字段），契约漏了字段在这里就暴露
  const impl: RpcContract<StrategyRpcContractDescriptor> = {
    guide: () => Promise.resolve(STRATEGY_GUIDE),
    listStrategies: ({ ownerId, filter }) =>
      Promise.resolve(strategyOverviews(owner(ownerId).overview, filter)),
    getStrategy: ({ ownerId, request }) =>
      Promise.resolve(strategyOverview(owner(ownerId).overview, request)),
    saveStrategyVersion: ({ ownerId, request }) => {
      const parsed = parseWireRequest(
        wire.saveStrategyVersion.input.shape.request,
        SaveScriptVersionRequestSchema,
        request,
      );
      if (!parsed.ok) return Promise.resolve(parsed);
      // 同 StrategyOwner：新建策略连带 v1 放进一个事务。
      const { storage, deps } = owner(ownerId);
      return saveScriptVersion(deps, parsed.data, (operation) =>
        storage.transactionSync(operation),
      );
    },
    runStrategyBacktest: async ({ ownerId, request }) => {
      const parsed = parseWireRequest(
        wire.runStrategyBacktest.input.shape.request,
        ScriptBacktestRequestSchema,
        request,
      );
      if (!parsed.ok) return parsed;
      const { deps, run } = owner(ownerId);
      const { interval } = parsed.data.config;
      const sample = isMinuteTimeframe(interval)
        ? { market: { coin: SAMPLE_MINUTE_RANGE.coin, interval }, range: SAMPLE_MINUTE_RANGE }
        : { market, range: SAMPLE_ARCHIVE_RANGE };
      return runScriptBacktest(deps, run, {
        versionId: parsed.data.versionId,
        config: { ...parsed.data.config, ...sample.market },
        from: sample.range.from,
        to: sample.range.to,
      });
    },
    listCustomObservations: ({ ownerId }) =>
      Promise.resolve(listCustomObservations(owner(ownerId).library)),
    getCustomObservation: ({ ownerId, request }) => {
      const parsed = parseWireRequest(
        wire.getCustomObservation.input.shape.request,
        CustomObservationRequestSchema,
        request,
      );
      if (!parsed.ok) return Promise.resolve(parsed);
      return Promise.resolve(getCustomObservation(owner(ownerId).library, parsed.data));
    },
    saveCustomObservation: ({ ownerId, request }) => {
      const parsed = parseWireRequest(
        wire.saveCustomObservation.input.shape.request,
        SaveCustomObservationRequestSchema,
        request,
      );
      if (!parsed.ok) return Promise.resolve(parsed);
      const { storage, library } = owner(ownerId);
      return Promise.resolve(
        storage.transactionSync(() => saveCustomObservation(library, parsed.data)),
      );
    },
    updateStrategyObservations: ({ ownerId, request }) => {
      const parsed = parseWireRequest(
        wire.updateStrategyObservations.input.shape.request,
        UpdateStrategyObservationsRequestSchema,
        request,
      );
      if (!parsed.ok) return Promise.resolve(parsed);
      return updateStrategyObservations(owner(ownerId).deps, parsed.data);
    },
    checkPaperDeployment: async ({ ownerId, request }) => {
      const parsed = parseWireRequest(
        wire.checkPaperDeployment.input.shape.request,
        ScriptDeploymentRequestSchema,
        request,
      );
      if (!parsed.ok) return parsed;
      const { deps, overview } = owner(ownerId);
      const now = isMinuteTimeframe(parsed.data.config.interval)
        ? SAMPLE_MINUTE_RANGE.to
        : deps.now();
      return checkScriptDeployment(
        { ...overview, archive: deps.archive, coverage, now: () => now },
        parsed.data,
      );
    },
    getPaperDeployment: ({ ownerId, request }) =>
      Promise.resolve(deploymentPreview(owner(ownerId).overview, request)),
    startPaperDeployment: notRunning,
    pausePaperDeployment: notRunning,
    stopPaperDeployment: notRunning,
    switchDeploymentVersion: notRunning,
    // 实盘（SIGLA-2056）：进程内没有 Bot 与 HL 账户，检查一律按实盘没开回，快照照读
    checkLiveDeployment: ({ request }) => {
      const parsed = parseWireRequest(
        wire.checkLiveDeployment.input.shape.request,
        ScriptDeploymentRequestSchema,
        request,
      );
      if (!parsed.ok) return Promise.resolve(parsed);
      const reasons = [{ code: "live_disabled" as const, message: "Live trading is not enabled" }];
      return Promise.resolve({ ok: false, error: "live_disabled", reasons, warnings: [] });
    },
    getLiveDeployment: ({ ownerId, request }) =>
      Promise.resolve(deploymentPreview(owner(ownerId).overview, request, "live")),
    startLiveDeployment: notRunning,
    pauseLiveDeployment: notRunning,
    stopLiveDeployment: notRunning,
    killSwitchEngaged: () => Promise.resolve({ paused: 0 }),
    // 进程内替身不跑实盘部署：没有可暂停的
  };
  return {
    ...strategyRpcClientOf(impl),
    getBacktestDetails: (ownerId, backtestId) => backtestDetails(owner(ownerId).deps, backtestId),
  };
}
