import { DurableObject } from "cloudflare:workers";
import { ZodError } from "zod";

import {
  drainOutbox,
  enqueue,
  nextOutboxDueAt,
  runAlarm,
  type SinkRegistry,
} from "@sigla/durable-work";
import { currentTraceCarrierOrNull, reportDeadLetter } from "@sigla/observability/cloudflare";
import {
  backtestDetails,
  botStrategies,
  checkScriptDeployment,
  checkScriptLiveDeployment,
  createArchiveCoverageReader,
  createBacktestDetailsStore,
  createBacktestRunner,
  createChunkedArchive,
  createDeploymentRunner,
  createLivePreflightAccountCache,
  createRunConfig,
  createScript,
  createSqliteDeploymentRepository,
  createSqliteOwnerIdentity,
  createSqliteSandboxWorkerLedger,
  createSqliteStrategyRepository,
  deploymentEquity,
  deploymentEvents,
  deploymentPerformanceView,
  deploymentPreview,
  deploymentView,
  getCustomObservation,
  listBacktests,
  listCustomObservations,
  listDeployments,
  liveStartReport,
  locateObservationErrors,
  migrateStrategySchema,
  nextDeploymentWake,
  quotaUsage,
  runBacktestWithConfig,
  runScriptBacktest,
  saveCustomObservation,
  saveScriptVersion,
  saveVersion,
  startScriptDeployment,
  startScriptLiveDeployment,
  STRATEGY_SCHEMA_MIGRATIONS,
  strategyDetail,
  strategyList,
  strategyOverview,
  strategyOverviews,
  strategyPushIntent,
  updateRunConfig,
  updateStrategyObservations,
  updateStrategyObservationsFromApp,
  type AdvanceFailure,
  type BacktestDeps,
  type BacktestDetailsResult,
  type BacktestListQuery,
  type BacktestListResult,
  type BacktestRecord,
  type BotStrategy,
  type CheckScriptDeploymentResult,
  type CheckScriptLiveDeploymentResult,
  type CreateScriptRequest,
  type CursorPage,
  type CustomObservationListItem,
  type CustomObservationRequest,
  type CustomObservationResult,
  type DeleteScriptResult,
  type Deployment,
  type DeploymentActionResult,
  type DeploymentDeps,
  type DeploymentEventsQuery,
  type DeploymentListItem,
  type DeploymentListQuery,
  type DeploymentNotifier,
  type DeploymentPerformance,
  type DeploymentPreviewResult,
  type DeploymentReporter,
  type DeploymentRunner,
  type DeploymentView,
  type EquityPoint,
  type IntrabarCheckRequest,
  type IntrabarCheckResult,
  type LiveAccountReadBusy,
  type LiveDriftChoice,
  type LiveKillSwitchPauseResult,
  type LivePhoneOnly,
  type LiveStartApproval,
  type LiveStartChecksQuery,
  type LiveStartReportResult,
  type LiveStopPosition,
  type LiveStopResult,
  type OwnerLastSeen,
  type PaperDeploymentRequest,
  type QuotaUsage,
  type ResumeDormantResult,
  type ResumeResult,
  type RunBacktestRequest,
  type RunBacktestResult,
  type RunConfig,
  type SaveCustomObservationRequest,
  type SaveCustomObservationResult,
  type SaveScriptVersionRequest,
  type SaveScriptVersionResult,
  type SaveVersionRequest,
  type SaveVersionResult,
  type ScriptBacktestRequest,
  type ScriptBacktestResult,
  type ScriptDeploymentRequest,
  type ScriptNotFound,
  type SequencedDeploymentEvent,
  type StartDeploymentRequest,
  type StartDeploymentResult,
  type StartLiveDeploymentRequest,
  type StartLiveDeploymentResult,
  type StartScriptDeploymentResult,
  type StopDeploymentResult,
  type StoredRunConfig,
  type StrategyDetail,
  type StrategyList,
  type StrategyListFilter,
  type StrategyOverviewItem,
  type StrategyOverviewRequest,
  type StrategyOverviewResult,
  type StrategyScript,
  type StrategySessionClient,
  type StrategyVersion,
  type SwitchVersionResult,
  type UpdateObservationsBody,
  type UpdateStrategyObservationsRequest,
  type UpdateStrategyObservationsResult,
} from "@sigla/strategy/server";

import type { Env } from "../bindings";
import { ARCHIVE_COLLECTOR_NAME } from "../collector/ArchiveCollector";
import {
  collectorRecentMarketMinutes,
  collectorRecentMinutes,
} from "../platform/collectorRecentMinutes";
import { createLiveAccountReader } from "../platform/liveAccountReader";
import { createExecutionLiveTradingGateway } from "../platform/liveTradingGateway";
import { isArchiveCollector, r2ChunkBucket } from "../platform/marketArchive";
import { EgressColo, recordBotHlRequest, StrategyMetrics } from "../platform/metrics";
import { STRATEGY_PUSH_TOPIC, strategyOutboxSinks } from "../platform/outboxSinks";
import { executionRpc, serverRpc } from "../platform/rpcClients";
import { createDynamicWorkerSandbox, type SandboxObserver } from "../sandbox/dynamicWorkerSandbox";
import { meteredBacktestRunner, meteredSandbox } from "../sandbox/sandboxMetrics";

// 所有者 DO（ADR-0227 第 2 条）：DO 名 = users 的 user_id，一个所有者一个 SQLite 库——不同所有者的策略天然互不可读。
// 只做装配：用例、仓储、引擎都在 `@sigla/strategy/server`。RPC 方法的入参已由路由层 zod 校验。
// 模拟部署（SIGLA-1877 / SIGLA-1879）：每个 DO 只挂一个 alarm，拨到名下活跃部署（运行中 + 暂停中：暂停的也按根走账本）里
// 最早的下一次推进（spec §5）与 outbox 最早到期的一行，二者取早。alarm 是持久的，发版重启后照常触发；模拟补跑，实盘只按最新
// 收盘下单（§11.4）。推送意图与部署状态变更同一事务入 outbox，alarm 投进推送 Queue（SIG-122，ADR-0330 §2）；所有者最近一次用
// App 的时刻经 server 查（休眠判定）。盘中止损（SIGLA-1878）由采集 DO 比对 1m 后唤醒 `checkIntrabar`。

/** alarm 的兜底间隔：先排到这么久之后再干活，任一环节抛错这条链也不断（ADR-0330 §2「先排后干」）。 */
const ALARM_FALLBACK_MS = 60_000;

function earliest(...times: (number | null)[]): number | null {
  const set = times.filter((time): time is number => time !== null);
  return set.length === 0 ? null : Math.min(...set);
}

/** 尽力而为的旁路失败：只记事件名与异常类名（spec §9：不记脚本内容）。 */
function logFailure(event: string, error: unknown): void {
  console.warn(JSON.stringify({ event, name: error instanceof Error ? error.name : "unknown" }));
}

export class StrategyOwner extends DurableObject<Env> {
  private readonly deps: BacktestDeps;
  private readonly colo = new EgressColo();
  /** 本所有者的回测排成一队（复用 / 配额判定到落库之间要 await 沙箱，SIGLA-1870）。 */
  private readonly runBacktestQueued: (request: RunBacktestRequest) => Promise<RunBacktestResult>;
  private readonly deploymentDeps: DeploymentDeps;
  /** 本所有者的部署操作（启动 / 停止 / alarm 推进）排成一队。 */
  private readonly deployments: DeploymentRunner;
  /** 所有者 user_id（来历见构造函数）；都拿不到为 null。 */
  private readonly userId: string | null;
  /** 上一次实盘分钟对账的时刻（只在内存里，DO 重启后从 0 起，先对一次）。 */
  private lastLiveSyncAt = 0;
  /** outbox topic → sink（集成测试换成替身 Queue）。 */
  private readonly outboxSinks: SinkRegistry;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // 迁移是同步的：构造函数跑完之前 DO 不接任何请求，无需 blockConcurrencyWhile。失败即构造失败、本次不服务。
    try {
      migrateStrategySchema(ctx.storage, STRATEGY_SCHEMA_MIGRATIONS, () => new Date());
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "strategy_schema_migration_failed",
          error: error instanceof Error ? error.name : "unknown",
        }),
      );
      throw error;
    }
    // 所有者 user_id（DO 名）：采集 DO 按 id 唤醒时没有名字，回读按名字寻址时记下的。运营指标（SIGLA-1886，spec §9）的
    // index、模拟部署推送与休眠判定（SIGLA-1962）都按它。
    const identity = createSqliteOwnerIdentity(ctx.storage.sql);
    if (ctx.id.name !== undefined) identity.remember(ctx.id.name);
    this.userId = ctx.id.name ?? identity.recall();
    const owner = this.userId ?? "unknown";
    this.outboxSinks = strategyOutboxSinks(env);
    const metrics = new StrategyMetrics(env.STRATEGY_METRICS, owner);
    const repository = createSqliteStrategyRepository(ctx.storage.sql);
    this.deps = {
      repository,
      // 行情归档（R2，SIGLA-1871）：production 采集写、两 env 只读同一个桶；回测从不直接请求 HL。
      archive: createChunkedArchive(r2ChunkBucket(env.MARKET_ARCHIVE)),
      // 回测大块结果（R2，SIGLA-1875）：按环境各一个桶，只由所有者 DO 按回测 id 读写。
      detailsStore: createBacktestDetailsStore(r2ChunkBucket(env.BACKTEST_RESULTS)),
      // 脚本（含官方模板）只在 Dynamic Workers 沙箱里执行：断网、限 CPU、屏蔽时间与随机数（SIGLA-1870）。逐根求值记耗时与结果
      //（SIGLA-1886）。
      // 出错落在自定义观察点代码里的，行列换回观察点自己的代码（SIG-202）。
      sandbox: locateObservationErrors(
        meteredSandbox(
          createDynamicWorkerSandbox(env.LOADER, this.sandboxObserver(metrics, owner)),
          metrics,
        ),
        repository,
      ),
      now: () => Date.now(),
      newId: () => crypto.randomUUID(),
    };
    this.runBacktestQueued = meteredBacktestRunner(createBacktestRunner(this.deps), metrics);
    const archiveCollector = () => env.ARCHIVE_COLLECTOR.getByName(ARCHIVE_COLLECTOR_NAME);
    const accountReader = (stop: boolean) =>
      createLiveAccountReader(
        env.SIGLA_ENV,
        (request) => recordBotHlRequest(env.BOT_METRICS, this.colo.current(), request),
        {
          reserve: (weight) => archiveCollector().reserveLiveAccountRead(weight, stop),
          settle: (id, weight) => archiveCollector().settleLiveAccountRead(id, weight),
          recordExtra: (weight) => archiveCollector().recordLiveAccountReadExtra(weight),
        },
      );
    this.deploymentDeps = {
      ...this.deps,
      deployments: createSqliteDeploymentRepository(ctx.storage),
      coverage: createArchiveCoverageReader(r2ChunkBucket(env.MARKET_ARCHIVE)),
      recentMinutes: collectorRecentMinutes(env, (error) =>
        logFailure("strategy_recent_minutes_failed", error),
      ),
      ...(isArchiveCollector(env)
        ? {
            recentMarketMinutes: collectorRecentMarketMinutes(env, (error) =>
              logFailure("strategy_recent_market_minutes_failed", error),
            ),
          }
        : {}),
      reporter: this.deploymentReporter(),
      notifier: this.deploymentNotifier(),
      ownerLastSeen: this.ownerLastSeen(),
      live: {
        enabled: env.STRATEGY_LIVE_ENABLED === "true",
        owner,
        network: env.SIGLA_ENV === "production" ? "mainnet" : "testnet",
        gateway: createExecutionLiveTradingGateway(executionRpc(env)),
        accounts: accountReader(false),
        stopAccounts: accountReader(true),
        preflightAccounts: createLivePreflightAccountCache(),
      },
    };
    this.deployments = createDeploymentRunner(this.deploymentDeps);
  }

  /**
   * 沙箱的观察者（SIGLA-1886）：当天第一次用到某个沙箱包记一次计费单位（日账本在 `owner_state`）；给 Dynamic Worker 挂
   * `SandboxTailer`，收每次调用的 CPU 时间与结局。
   */
  private sandboxObserver(metrics: StrategyMetrics, owner: string): SandboxObserver {
    const workers = createSqliteSandboxWorkerLedger(this.ctx.storage.sql);
    return {
      workerUsed: (id, tier) => {
        if (workers.firstUseToday(id, Date.now())) metrics.sandboxWorker({ tier });
      },
      tails: (tier) => [this.ctx.exports.SandboxTailer({ props: { owner, tier } })],
    };
  }

  /**
   * 把名下部署的情况报给本环境的采集 DO：在跑的币（production 每轮先抓；staging 的部署读同一份归档，报不到 production 的
   * 采集，只是推进可能晚几分钟）与正在走的那根里的触发区间（盘中检查，两个环境都做，SIGLA-1878）。按 DO id 报，采集 DO
   * 按它唤醒。报失败只记日志，不影响部署本身（收盘那一步兜底）。
   */
  private deploymentReporter(): DeploymentReporter {
    const owner = this.ctx.id.toString();
    const collector = () => this.env.ARCHIVE_COLLECTOR.getByName(ARCHIVE_COLLECTOR_NAME);
    return {
      async report(report) {
        try {
          await collector().replaceDeployments(owner, report);
        } catch (error) {
          logFailure("strategy_deployment_report_failed", error);
        }
      },
    };
  }

  /** 所有者 user_id（推送意图与最近活跃时间都按它）；名字和回读都拿不到就记日志，不静默失效。 */
  private ownerId(): string | null {
    if (this.userId === null) logFailure("strategy_owner_name_missing", null);
    return this.userId;
  }

  /**
   * 部署的推送（SIGLA-1879）：在部署状态变更的同一事务里入 outbox（SIG-122，ADR-0330 §2），alarm 投进推送 Queue，apps/server
   * 按 `strategy` 订阅发。事务提交后的微任务里把 alarm 拨近：投递不等下一次部署推进。
   * trace = 当前活动 span 的 `TraceCarrier`（ADR-0317 §4，SIG-56）；DO 的 alarm 等 Sentry 没包裹的入口里没有活动 span，存 null。
   */
  private deploymentNotifier(): DeploymentNotifier {
    return {
      notify: (notices) => {
        const userId = this.ownerId();
        if (userId === null) return;
        const now = Date.now();
        for (const notice of notices) {
          // 契约校验只在 enqueue 里做一次（topic schema，SIG-52 review #10）：形状不合（ZodError，抛在任何 SQL 之前）只记日志
          // 跳过——推送不能把（含实盘账本的）状态变更拖回滚；入表的 SQL 失败照抛、整体回滚。
          try {
            enqueue(
              this.ctx.storage.sql,
              STRATEGY_PUSH_TOPIC,
              strategyPushIntent(userId, notice, now),
              {
                now,
                trace: currentTraceCarrierOrNull(),
              },
            );
          } catch (error) {
            if (!(error instanceof ZodError)) throw error;
            logFailure("strategy_push_intent_invalid", error);
          }
        }
        queueMicrotask(() => {
          this.scheduleAlarm().catch((error: unknown) => {
            logFailure("strategy_outbox_arm_failed", error);
          });
        });
      },
    };
  }

  /** 所有者最近一次用 App 的时刻（经 server 查 users）；server / 用户库不可用 → 不知道（不判休眠）。 */
  private ownerLastSeen(): OwnerLastSeen {
    return {
      lastSeenAt: async () => {
        const userId = this.ownerId();
        if (userId === null) return null;
        try {
          const seen = await serverRpc(this.env).lastSeenAt(userId);
          return seen === null ? null : Date.parse(seen);
        } catch (error) {
          logFailure("strategy_owner_last_seen_unavailable", error);
          return null;
        }
      },
    };
  }

  /** 名下活跃部署（运行中 + 暂停中）最早的下一次推进与 outbox 最早到期中的较早者；都没有 → null。 */
  private nextWakeAt(): number | null {
    return earliest(nextDeploymentWake(this.deploymentDeps), nextOutboxDueAt(this.ctx.storage.sql));
  }

  /** alarm 拨到 {@link nextWakeAt}；都没有就撤掉。 */
  private async scheduleAlarm(): Promise<void> {
    const at = this.nextWakeAt();
    if (at === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(at);
  }

  /**
   * 先排兜底拍，再推进部署、投 outbox（推进中新入表的意图同一拍投出），最后从最新状态重算下一拍：drain 等 sendBatch 时
   * 并发进来的部署 RPC 已落进部署表，重算看得到，收尾不会把它拨的 alarm 删掉（SIG-52 review #1）。
   */
  override async alarm(): Promise<void> {
    await runAlarm(this.ctx.storage, {
      fallbackMs: ALARM_FALLBACK_MS,
      tasks: [
        { name: "deployments", run: () => this.advanceDeployments() },
        { name: "outbox", run: () => this.drainOutbox() },
      ],
      reschedule: () => this.nextWakeAt(),
    });
  }

  private async drainOutbox(): Promise<number | null> {
    const { nextDueAt } = await drainOutbox({
      sql: this.ctx.storage.sql,
      sinks: this.outboxSinks,
      now: () => Date.now(),
      // 只记 topic 与异常类名，不记载荷（ADR-0330 §2）；同时上报 Sentry（SIG-56）。
      onDead: ({ topic, attempts, errorClass }) => {
        console.error(
          JSON.stringify({ event: "strategy_outbox_dead", topic, attempts, errorClass }),
        );
        reportDeadLetter("strategy_outbox_dead", { topic, attempts, errorClass });
      },
    });
    return nextDueAt;
  }

  private async advanceDeployments(): Promise<number | null> {
    const failures = await this.deployments.advance();
    for (const failure of failures) {
      // 只记部署 id 与异常类名（spec §9：不记脚本内容）。30 秒后再试。
      console.error(
        JSON.stringify({
          event: "strategy_deployment_advance_failed",
          deploymentId: failure.deploymentId,
          name: failure.error instanceof Error ? failure.error.name : "unknown",
        }),
      );
    }
    // 实盘部署的分钟对账（SIGLA-2045）：只读 HL 仓位，对不上才拉成交明细；失败的下一分钟再来。刚停止的实盘部署还有回执没对上
    // 实收的，在这里补对账，5 分钟还没对上记一条 `LiveReconcileAfterStopTimeout`（SIGLA-2322）。归档没跟上时 alarm 30 秒一重试，对账
    // 不跟着加密（距上次不到 55 秒就跳过；DO 重启后先对一次）。
    const now = Date.now();
    let syncFailures: readonly AdvanceFailure[] = [];
    if (now - this.lastLiveSyncAt >= 55_000) {
      this.lastLiveSyncAt = now;
      syncFailures = await this.deployments.syncLive();
    }
    for (const failure of syncFailures) {
      console.error(
        JSON.stringify({
          event: "strategy_live_sync_failed",
          deploymentId: failure.deploymentId,
          name: failure.error instanceof Error ? failure.error.name : "unknown",
        }),
      );
    }
    return nextDeploymentWake(this.deploymentDeps);
  }

  createScript(request: CreateScriptRequest): StrategyScript {
    return createScript(this.deps, request);
  }

  renameScript(scriptId: string, name: string): StrategyScript | null {
    return this.deps.repository.renameScript(scriptId, name);
  }

  deleteScript(scriptId: string): Promise<DeleteScriptResult> {
    return this.deployments.deleteScript(scriptId);
  }

  /** 策略详情：脚本、版本、运行配置 + 运行表现（SIGLA-2186）。 */
  strategyDetail(scriptId: string): StrategyDetail | null {
    return strategyDetail(this.deploymentDeps, scriptId);
  }

  /** 策略列表：概览 + 归属 Bot + 运行汇总（SIGLA-2186 / SIGLA-2187）；可只看归属某个 Bot 的。 */
  strategyList(filter: StrategyListFilter = {}): StrategyList {
    return strategyList(this.deploymentDeps, filter);
  }

  saveVersion(scriptId: string, request: SaveVersionRequest): Promise<SaveVersionResult> {
    return saveVersion(this.deps, scriptId, request);
  }

  getVersion(versionId: string): StrategyVersion | null {
    return this.deps.repository.getVersion(versionId);
  }

  createRunConfig(scriptId: string, config: RunConfig): StoredRunConfig | null {
    return createRunConfig(this.deps, scriptId, config);
  }

  updateRunConfig(runConfigId: string, config: RunConfig): ReturnType<typeof updateRunConfig> {
    return updateRunConfig(this.deps, runConfigId, config);
  }

  getRunConfig(runConfigId: string): StoredRunConfig | null {
    return this.deps.repository.getRunConfig(runConfigId);
  }

  runBacktest(request: RunBacktestRequest): Promise<RunBacktestResult> {
    return this.runBacktestQueued(request);
  }

  runBacktestWithConfig(
    request: ScriptBacktestRequest,
  ): Promise<ScriptBacktestResult | ScriptNotFound> {
    return runBacktestWithConfig(this.deps, this.runBacktestQueued, request);
  }

  getBacktest(backtestId: string): BacktestRecord | null {
    return this.deps.repository.getBacktest(backtestId);
  }

  backtestDetails(backtestId: string): Promise<BacktestDetailsResult> {
    return backtestDetails(this.deps, backtestId);
  }

  listBacktests(scriptId: string, query: BacktestListQuery): BacktestListResult {
    return listBacktests(this.deps, scriptId, query);
  }

  /** 今天的回测配额与活跃部署数（SIGLA-1976）。 */
  quota(): QuotaUsage {
    return quotaUsage(this.deploymentDeps);
  }

  async startDeployment(request: StartDeploymentRequest): Promise<StartDeploymentResult> {
    const result = await this.deployments.start(request);
    await this.scheduleAlarm();
    return result;
  }

  /** 开实盘流程的检查步（SIGLA-2053）：只读，不设杠杆、不建部署。 */
  liveStartReport(query: LiveStartChecksQuery): Promise<LiveStartReportResult> {
    return liveStartReport(this.deploymentDeps, query);
  }

  async startLiveDeployment(
    request: StartLiveDeploymentRequest,
    client: StrategySessionClient,
  ): Promise<StartLiveDeploymentResult | ScriptNotFound> {
    const result = await this.deployments.startLive(request, client);
    await this.scheduleAlarm();
    return result;
  }

  async stopDeployment(
    deploymentId: string,
    position?: LiveStopPosition,
  ): Promise<StopDeploymentResult | LiveStopResult | LiveAccountReadBusy> {
    const result = await this.deployments.stop(deploymentId, position);
    await this.scheduleAlarm();
    return result;
  }

  async pauseDeployment(deploymentId: string): Promise<DeploymentActionResult> {
    return this.deployments.pause(deploymentId);
  }

  /** 执行环境拉下 kill switch 时（`kill_switch.changed` 事件，SIG-90）：确认确实拉着，再暂停全部运行中的实盘部署。 */
  async pauseLiveForKillSwitch(): Promise<LiveKillSwitchPauseResult> {
    return this.deployments.pauseLiveForKillSwitch();
  }

  /** `client` 来自服务端签发的会话；实盘只接受手机（spec §11.7）。实盘有仓位偏差时 `driftChoice` 是所有者的选择（SIGLA-2048）。 */
  async resumeDeployment(
    deploymentId: string,
    client?: StrategySessionClient,
    driftChoice?: LiveDriftChoice,
  ): Promise<ResumeResult> {
    const result = await this.deployments.resume(deploymentId, client, driftChoice);
    await this.scheduleAlarm();
    return result;
  }

  async resumeDormantDeployments(): Promise<ResumeDormantResult> {
    const result = await this.deployments.resumeDormant();
    await this.scheduleAlarm();
    return result;
  }

  switchDeploymentVersion(
    deploymentId: string,
    versionId: string,
    client?: StrategySessionClient,
  ): Promise<SwitchVersionResult | LivePhoneOnly> {
    return this.deployments.switchVersion(deploymentId, versionId, client);
  }

  muteDeployment(deploymentId: string, muted: boolean): Promise<DeploymentActionResult> {
    return this.deployments.mute(deploymentId, muted);
  }

  /** 采集 DO 唤醒的盘中检查（SIGLA-1878）：碰到触发区间的部署在那一分钟成交。 */
  checkIntrabar(request: IntrabarCheckRequest): Promise<IntrabarCheckResult> {
    return this.deployments.intrabar(request);
  }

  deploymentView(deploymentId: string): DeploymentView | null {
    return deploymentView(this.deploymentDeps, deploymentId);
  }

  deploymentEquity(deploymentId: string): EquityPoint[] | null {
    return deploymentEquity(this.deploymentDeps, deploymentId);
  }

  /** 部署的运行表现：统计指标、每笔盈亏分布、每日盈亏（SIGLA-2186）。 */
  deploymentPerformance(deploymentId: string): DeploymentPerformance | null {
    return deploymentPerformanceView(this.deploymentDeps, deploymentId);
  }

  listDeployments(query: DeploymentListQuery): CursorPage<DeploymentListItem> {
    return listDeployments(this.deploymentDeps, query);
  }

  deploymentEvents(
    deploymentId: string,
    query: DeploymentEventsQuery,
  ): CursorPage<SequencedDeploymentEvent> | null {
    return deploymentEvents(this.deploymentDeps, deploymentId, query);
  }

  // —— 编写入口（`StrategyRpc`，SIGLA-1876）：入参已由入口 zod 校验 ——

  strategyOverviews(filter: StrategyListFilter = {}): StrategyOverviewItem[] {
    return strategyOverviews(this.deploymentDeps, filter);
  }

  /** 归属这个 Bot 的策略，带活跃部署数与其中的实盘数（SIGLA-2187）。 */
  botStrategies(botId: string): BotStrategy[] {
    return botStrategies(this.deploymentDeps, botId);
  }

  strategyOverview(request: StrategyOverviewRequest): StrategyOverviewResult {
    return strategyOverview(this.deploymentDeps, request);
  }

  /** 新建策略连带 v1 是两次写：放进一个事务，追加版本失败就不留空策略。 */
  saveScriptVersion(request: SaveScriptVersionRequest): Promise<SaveScriptVersionResult> {
    return saveScriptVersion(this.deps, request, (operation) =>
      this.ctx.storage.transactionSync(operation),
    );
  }

  runScriptBacktest(request: ScriptBacktestRequest): Promise<ScriptBacktestResult> {
    return runScriptBacktest(this.deps, this.runBacktestQueued, request);
  }

  // —— 观察点库（SIG-202）：新建 / 修改只经编写入口（AI）；App 读库、把策略更新到新版观察点 ——

  listCustomObservations(): CustomObservationListItem[] {
    return listCustomObservations(this.deploymentDeps);
  }

  getCustomObservation(request: CustomObservationRequest): CustomObservationResult {
    return getCustomObservation(this.deploymentDeps, request);
  }

  saveCustomObservation(request: SaveCustomObservationRequest): SaveCustomObservationResult {
    return this.ctx.storage.transactionSync(() =>
      saveCustomObservation(this.deploymentDeps, request),
    );
  }

  /** 编写入口（Bot）：出处记请求带的 Bot。 */
  updateStrategyObservations(
    request: UpdateStrategyObservationsRequest,
  ): Promise<UpdateStrategyObservationsResult> {
    return updateStrategyObservations(this.deps, request);
  }

  /** App 里点「Update」（HTTP）：出处记所有者自己。 */
  updateStrategyObservationsFromApp(
    scriptId: string,
    body: UpdateObservationsBody,
  ): Promise<UpdateStrategyObservationsResult> {
    return updateStrategyObservationsFromApp(this.deps, scriptId, body);
  }

  // —— 编写入口的模拟部署（SIGLA-1880）：Bot 先检查 / 读快照建确认卡，用户批准后再启动；暂停 / 停止 / 换版本用上面的方法 ——

  checkScriptDeployment(request: ScriptDeploymentRequest): Promise<CheckScriptDeploymentResult> {
    return checkScriptDeployment(this.deploymentDeps, request);
  }

  async startScriptDeployment(
    request: ScriptDeploymentRequest,
  ): Promise<StartScriptDeploymentResult> {
    const result = await startScriptDeployment(
      this.deploymentDeps,
      (start, provenance) => this.deployments.start(start, provenance),
      request,
    );
    await this.scheduleAlarm();
    return result;
  }

  deploymentPreview(
    request: PaperDeploymentRequest,
    mode: Deployment["mode"] = "paper",
  ): DeploymentPreviewResult {
    return deploymentPreview(this.deploymentDeps, request, mode);
  }

  // —— 编写入口的实盘部署（SIGLA-2056）：Bot 建确认卡前检查，手机上批准后启动 ——

  checkScriptLiveDeployment(
    request: ScriptDeploymentRequest,
  ): Promise<CheckScriptLiveDeploymentResult> {
    return checkScriptLiveDeployment(this.deploymentDeps, request);
  }

  async startScriptLiveDeployment(
    request: ScriptDeploymentRequest,
    approval: LiveStartApproval,
  ): Promise<StartLiveDeploymentResult> {
    const result = await startScriptLiveDeployment(
      this.deploymentDeps,
      (start, startClient, provenance) =>
        this.deployments.startLive(start, startClient, provenance),
      request,
      approval,
    );
    await this.scheduleAlarm();
    return result;
  }
}
