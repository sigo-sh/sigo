import type { MarketMinuteRow, MarketMinuteSource } from "../domain/archive/marketMinutes";
import type { EquityPoint } from "../domain/calculators/backtestSummary";
import type { DeploymentNotice } from "../domain/deployment/notices";
import type { BacktestError, BacktestInput, BacktestOutcome } from "../domain/engine/backtest";
import type {
  EngineSnapshot,
  StepInputWithoutScript,
  StepOutcome,
  WarmupInput,
  WarmupOutcome,
} from "../domain/engine/session";
import type { CustomObservation } from "../domain/entities/customObservation";
import type { Deployment, DeploymentChange, DeploymentEvent } from "../domain/entities/deployment";
import type {
  BacktestDetails,
  BacktestRecord,
  Provenance,
  StoredRunConfig,
  StrategyScript,
  StrategyVersion,
  StrategyVersionSummary,
} from "../domain/entities/strategy";
import type { LiveOpenSpend } from "../domain/live/openBudget";
import type { ArchiveCandle, FundingRate, MarketSpec } from "../domain/value-objects/marketData";
import type { RunConfig } from "../domain/value-objects/runConfig";
import type { Timeframe } from "../domain/value-objects/timeframe";
import type { DeploymentReport } from "./archive/ports";

export type { DeploymentChange } from "../domain/entities/deployment";

// 应用层端口：所有者 DO 的存储（SQLite，同步）与行情归档（读）。实现在 infrastructure，装配在 apps/strategy。

/** 观察点库（SIG-202）：每条按修订只追加，没有改 / 删。 */
export interface ObservationLibraryRepository {
  /** 追加一个修订：修订号 = 这一条已有修订数 + 1（新的一条从 1 起）。 */
  appendCustomObservation(
    revision: Omit<CustomObservation, "revision" | "createdAt" | "updatedAt" | "provenance"> & {
      readonly savedAt: number;
      readonly provenance: Provenance | null;
    },
  ): CustomObservation;
  /** 某个修订；不给修订号 = 最新的。没有 → null。 */
  getCustomObservation(observationId: string, revision?: number): CustomObservation | null;
  /** 库里每一条的最新修订（按建立先后）。 */
  listCustomObservations(): CustomObservation[];
}

/**
 * 所有者 DO 内的仓储：DO 名 = users 的 user_id，一个所有者一个实例，所以端口本身不带所有者维度。观察点库与策略同库（版本保存时
 * 要从库里抄副本）。
 */
export interface StrategyRepository extends ObservationLibraryRepository {
  createScript(script: StrategyScript): void;
  renameScript(scriptId: string, name: string): StrategyScript | null;
  softDeleteScript(scriptId: string, deletedAt: number): void;
  listScripts(): StrategyScript[];
  getScript(scriptId: string, options?: { readonly includeDeleted: true }): StrategyScript | null;
  /** 版本号 = 该脚本已有版本数 + 1；只追加，没有改 / 删。 */
  appendVersion(version: Omit<StrategyVersion, "number">): StrategyVersion;
  listVersions(scriptId: string): StrategyVersionSummary[];
  getVersion(versionId: string): StrategyVersion | null;
  /** 把版本记进 `day`（UTC 日起点）那天的沙箱包，顺带清掉更早的日子；已记过则不变。 */
  addToSandboxBundle(day: number, versionId: string): void;
  /** `day` 那天沙箱包里的版本 id，按 id 升序。 */
  listSandboxBundleIds(day: number): string[];
  /** 这些版本的转译产物（顺序同入参）。 */
  getExecutableVersions(versionIds: readonly string[]): ExecutableVersion[];
  createRunConfig(runConfig: StoredRunConfig): void;
  /** 只改配置内容与更新时间；不存在 → false。 */
  updateRunConfig(runConfigId: string, config: RunConfig, updatedAt: number): boolean;
  getRunConfig(runConfigId: string): StoredRunConfig | null;
  listRunConfigs(scriptId: string): StoredRunConfig[];
  /** `reuseKey` = 结果复用的键（`backtestReuseKey`）。 */
  saveBacktest(record: BacktestRecord, reuseKey: string): void;
  getBacktest(backtestId: string): BacktestRecord | null;
  /** 该版本在同币同周期上最近一次成功的回测（开实盘的前提，spec §11.1）；没有 → null。 */
  latestCompletedBacktest(
    versionId: string,
    coin: string,
    interval: Timeframe,
  ): BacktestRecord | null;
  /** 该脚本的回测（新的在前，至多 `limit` 条）。 */
  listBacktests(filter: BacktestListFilter): BacktestRecord[];
  /** 复用键相同的已有回测（最早那条）；没有 → null。 */
  findBacktestByReuseKey(reuseKey: string): BacktestRecord | null;
  /** 某时刻起新跑的回测条数，软删策略仍计入（命中复用不新增记录）。 */
  countBacktestsSince(time: number): number;
  /** 只用于撤销刚占位的记录（大块结果写 R2 失败）；回测记录没有别的删除入口。 */
  deleteBacktest(backtestId: string): void;
}

export interface BacktestListFilter {
  readonly scriptId: string;
  /** 只要这个版本的。 */
  readonly versionId?: string | undefined;
  /** 只要比这条更早的（游标）；这条不在该脚本下 → 空。 */
  readonly before?: string | undefined;
  readonly limit: number;
}

/** 版本在沙箱里执行的东西：id + 转译产物。 */
export interface ExecutableVersion {
  readonly id: string;
  readonly compiled: string;
}

/**
 * 一个沙箱包：所有者当天用到的版本打在一起（ADR-0227 第 3 条，计费按「每天用到的不同 Worker」算）。`versionIds` 定了包的
 * 身份；产物只在沙箱真要装载时才读（`loadCode`），已经热着的包不用每次把全部产物从库里捞出来。
 */
export interface SandboxBundle {
  readonly versionIds: readonly string[];
  loadCode(): readonly ExecutableVersion[];
}

/** 沙箱里跑一次回测要的行情与配置（脚本由沙箱按版本 id 从包里装载）。 */
export type SandboxBacktestInput = Omit<BacktestInput, "script" | "locateError">;

export interface SandboxBacktestRequest {
  readonly bundle: SandboxBundle;
  /** 要回测的版本（必在包里）。 */
  readonly versionId: string;
  readonly input: SandboxBacktestInput;
}

/** 沙箱里预热要的行情与配置（启动模拟部署时，SIGLA-1877）。 */
export type SandboxWarmupInput = Omit<WarmupInput, "script" | "locateError">;

export interface SandboxWarmupRequest {
  readonly bundle: SandboxBundle;
  readonly versionId: string;
  readonly input: SandboxWarmupInput;
}

/** 沙箱里推进一步要的东西：快照、刚收盘的那根、这根时段的资金费、模式。 */
export type SandboxStepInput = StepInputWithoutScript;

export interface SandboxStepRequest {
  readonly bundle: SandboxBundle;
  readonly versionId: string;
  readonly input: SandboxStepInput;
}

/** 推进一步的结果；`ok: false` = 沙箱把这次求值掐掉了（超 CPU / 超内存），没拿到快照。 */
export type SandboxStepResult =
  | { readonly ok: true; readonly outcome: StepOutcome }
  | { readonly ok: false; readonly error: BacktestError };

/**
 * 不可信脚本的执行环境（ADR-0227 第 3 / 6 条）：整段回测、模拟部署的启动预热各一次调用跑完；模拟部署每根收盘推进一步
 * 一次调用（单次求值的 CPU 上限）。实现是 apps/strategy 的 Dynamic Workers 外壳；换成 Workers for Platforms / Containers
 * 只换实现。脚本层面的失败——包括被沙箱掐掉（超 CPU / 超内存）——在结果里；沙箱自身的故障（引擎 bug、平台错误）抛出。
 */
export interface ScriptSandbox {
  backtest(request: SandboxBacktestRequest): Promise<BacktestOutcome>;
  warmup(request: SandboxWarmupRequest): Promise<WarmupOutcome>;
  step(request: SandboxStepRequest): Promise<SandboxStepResult>;
}

/** 模拟部署的存储（所有者 DO 的 SQLite，SIGLA-1877 / SIGLA-1879）：部署、两根之间的引擎快照、事件、权益曲线。 */
export interface DeploymentRepository {
  insert(deployment: Deployment, snapshot: EngineSnapshot): void;
  get(deploymentId: string): Deployment | null;
  snapshot(deploymentId: string): EngineSnapshot | null;
  /** 活跃的部署（运行中 + 暂停中，按下一次推进时刻升序）。 */
  listActive(): Deployment[];
  /** `time`（含）以来停止的部署（停止后补对账用，SIGLA-2322）。 */
  listStoppedSince(time: number): Deployment[];
  /** 部署列表（新启动的在前，至多 `limit` 条）。 */
  list(filter: DeploymentListFilter): Deployment[];
  /** 符合条件的部署数（SIGLA-2186：策略详情里「已停止 N 个」）。 */
  count(filter: Pick<DeploymentListFilter, "scriptId" | "status">): number;
  /** 写下部署的新样子、快照，追加这次的事件与权益点；`alongside` 在同一事务里跑（抛错 = 整个变更回滚）。 */
  save(deployment: Deployment, change: DeploymentChange, alongside?: () => void): void;
  reschedule(deploymentId: string, nextRunAt: number): void;
  setMuted(deploymentId: string, muted: boolean): void;
  /** 上次查所有者最近活跃时间的时刻；没查过 = null。 */
  dormancyCheckedAt(): number | null;
  markDormancyChecked(at: number): void;
  /**
   * 所有者最近发出的开仓类实盘写（SIGLA-2342）：收盘开仓按它排队，不超 Bot 的每分钟额度。存在所有者 DO 里，重启不丢；没记过 = 空。
   */
  liveOpenSpends(): LiveOpenSpend[];
  /** 整份替换（调用方先剔掉滑出窗口的）。 */
  saveLiveOpenSpends(spends: readonly LiveOpenSpend[]): void;
  /** 事件（新的在前，至多 `limit` 条），带部署内的编号。 */
  events(deploymentId: string, filter: DeploymentEventFilter): StoredDeploymentEvent[];
  /** 某一种的全部事件（按先后）：引擎升级记录不能被大量成交挤出最近事件。 */
  eventsOfKind(deploymentId: string, kind: DeploymentEvent["kind"]): DeploymentEvent[];
  /** 这几种事件的全部记录，带编号、按发生先后；给要看全量的读模型（实盘手续费结算，SIGLA-2054）。 */
  storedEventsOfKinds(
    deploymentId: string,
    kinds: readonly DeploymentEvent["kind"][],
  ): StoredDeploymentEvent[];
  /** 权益曲线（时间升序）。 */
  equityCurve(deploymentId: string): EquityPoint[];
}

export interface DeploymentListFilter {
  /** active = 运行中 + 暂停中；不给 = 全部。 */
  readonly status?: "active" | "stopped" | undefined;
  /** 只要这个策略的。 */
  readonly scriptId?: string | undefined;
  /** 只要比这个部署更早启动的（游标）；这个部署不存在 → 空。 */
  readonly before?: string | undefined;
  readonly limit: number;
}

export interface DeploymentEventFilter {
  /** 只要这几种；不给 = 全部。 */
  readonly kinds?: readonly DeploymentEvent["kind"][] | undefined;
  /** 只读缺根等待记录，排除已跳过缺口的记录。 */
  readonly waitingForCandle?: true;
  /** 只要编号比它小的（更早的，游标）。 */
  readonly beforeSeq?: number | undefined;
  readonly limit: number;
}

/** 事件 + 它在部署内的编号（从 1 起，按发生先后，只追加）。 */
export interface StoredDeploymentEvent {
  readonly seq: number;
  readonly event: DeploymentEvent;
}

/**
 * 部署的推送（SIGLA-1879）：🔒 在部署状态变更的同一事务里同步调（事务 outbox，ADR-0330 §2 / SIG-122）——只入表，
 * 由所有者 DO 的 alarm 投出。抛错 = 这次状态变更一起回滚。
 */
export interface DeploymentNotifier {
  notify(notices: readonly DeploymentNotice[]): void;
}

/** 所有者最近一次用 App 的时刻（users 的 last_seen，经 server 查）。不知道（server 不可用）→ null。 */
export interface OwnerLastSeen {
  lastSeenAt(): Promise<number | null>;
}

/**
 * apps/server 的 SessionRpc 为策略 Worker 答「用户最近一次用 App 的时刻」（SIGLA-1879）：任何服务校验会话都会刷新它（按
 * 分钟节流）。消费方定义契约（同 bot 的 `BotPushSubscriptionCounter`），前后兼容：改形状先发 server 再发 strategy。
 * ISO 8601；没有会话 → null；用户库不可用时抛错。
 */
export interface UserLastSeenReader {
  lastSeenAt(userId: string): Promise<string | null>;
}

/**
 * 把名下部署的情况报给采集 DO（整组替换）：有活跃部署的币（它每轮先抓这些币，收盘后几秒就能推进，SIGLA-1877），以及正在走的
 * 那根里各部署的触发区间（盘中检查按它比对 1m，SIGLA-1878）。尽力而为：失败不影响部署本身，只是可能晚几分钟推进、盘中
 * 漏检（收盘那一步兜底）。
 */
export interface DeploymentReporter {
  report(report: DeploymentReport): Promise<void>;
}

/** 回测大块结果（权益曲线、逐笔交易…）的存储：R2，按回测 id 存取（spec §4）。按环境隔离，不和行情归档共用桶。 */
export interface BacktestDetailsStore {
  save(backtestId: string, details: BacktestDetails): Promise<void>;
  /** 没有 → null。 */
  load(backtestId: string): Promise<BacktestDetails | null>;
}

/**
 * 采集 DO 手里还没写进归档小时块的近期 1m（SIG-206）：1m / 5m 部署收盘后几秒就要推进，归档按 UTC 小时封存跟不上。production
 * 只读采集的 SQLite 缓冲（SIG-193，和之后封存进归档的是同一份原生 1m），不打 HL；staging 的采集没有行情流，按需拉 HL（计入盘中
 * 同一本权重账，预算不够时这次不拉）。尽力而为：拿不到返回空，部署 30 秒后再看。
 */
export interface RecentMinutesPort {
  /** `from`（含）起已收盘的原生 1m（升序，可能有缺口）。 */
  recentMinutes(coin: string, from: number): Promise<readonly ArchiveCandle[]>;
}

export type RecentMarketMinutes = (
  coin: string,
  source: MarketMinuteSource,
  from: number,
  to: number,
) => Promise<readonly MarketMinuteRow[]>;

/** 一段行情：K 线或资金费 + 用到的最大数据修订号（报告注明，spec §4）。 */
export interface ArchiveSlice<T> {
  readonly rows: readonly T[];
  /** 没读到任何分块 → null。 */
  readonly revision: number | null;
}

/** 单个归档对象（如市场参数）+ 它的数据修订号。 */
export interface ArchiveEntry<T> {
  readonly value: T;
  readonly revision: number;
}

/** 读归档的视点：不给 = 最新；给修订号 R = 复现当时（每块取 ≤ R 的最新修订，`domain/archive/revisions.ts`）。 */
export interface ArchiveReadOptions {
  readonly asOfRevision?: number;
}

/** 行情归档（spec §6）：回测与模拟运行只从这里读行情，不各自请求 HL。区间均为 `[from, to)`（ms）。 */
export interface MarketArchive {
  market(coin: string, options?: ArchiveReadOptions): Promise<ArchiveEntry<MarketSpec> | null>;
  candles(
    coin: string,
    interval: Timeframe,
    from: number,
    to: number,
    options?: ArchiveReadOptions,
  ): Promise<ArchiveSlice<ArchiveCandle>>;
  funding(
    coin: string,
    from: number,
    to: number,
    options?: ArchiveReadOptions,
  ): Promise<ArchiveSlice<FundingRate>>;
  /** 只读脚本所需的分钟，分钟内多条快照时以最后一条为准。 */
  marketMinutes(
    coin: string,
    source: MarketMinuteSource,
    minutes: ReadonlySet<number>,
  ): Promise<ArchiveSlice<MarketMinuteRow>>;
  marketMinuteStart(coin: string, source: MarketMinuteSource): Promise<number | null>;
}
