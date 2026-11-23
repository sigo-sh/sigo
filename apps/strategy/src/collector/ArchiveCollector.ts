import { DurableObject } from "cloudflare:workers";

import { runAlarm } from "@sigla/durable-work";
import {
  ARCHIVE_COLLECTOR_SCHEMA_MIGRATIONS,
  AssetCtxCollector,
  assetCtxMinuteStart,
  captureMinuteStream,
  checkBudget,
  collectionHealth,
  createArchiveWriter,
  createAssetCtxArchiveWriter,
  createChunkedArchive,
  createSqliteAssetCtxRepository,
  createSqliteCollectorRepository,
  createSqliteDeployedCoinsRegistry,
  createSqliteIntrabarRepository,
  createSqliteMinuteArchive,
  createSqlitePredictedFundingBuffer,
  drainCollection,
  HlAssetCtxStream,
  HlCandleStream,
  intrabarWatching,
  LIVE_STOP_WEIGHT_RESERVE,
  MARKET_MINUTE_BUFFER_MS,
  migrateStrategySchema,
  minuteArchiveCoverage,
  minuteHourChunk,
  nextMinuteCaptureAt,
  nextMinuteCheckAt,
  runIntrabarCheck,
  runMinuteCollection,
  runPredictedFundingTick,
  scheduleArchiveEnrichment,
  scheduleCollection,
  serveRecentMinutes,
  settledMinute,
  streamSteady,
  WEIGHT_WINDOW_MS,
  weightShares,
  type ArchiveEvent,
  type BudgetDecision,
  type CollectionHealth,
  type CollectorDeps,
  type CollectorStateRepository,
  type DeployedCoinsRegistry,
  type DeploymentReport,
  type DrainResult,
  type HlMarketDataPort,
  type IntrabarDeps,
  type IntrabarStateRepository,
  type IntrabarTickResult,
  type MarketMinuteRow,
  type MarketMinuteSource,
  type MinuteArchiveBuffer,
  type MinuteFeedEntry,
  type PredictedFundingBuffer,
  type StreamProblem,
  type WeightShares,
} from "@sigla/strategy/server";

import type { Env } from "../bindings";
import { createMainnetMarketData } from "../platform/hlInfo";
import { createMainnetArchiveChannels } from "../platform/hlStream";
import { isArchiveCollector, putNewArchiveChunk, r2ChunkBucket } from "../platform/marketArchive";
import { EgressColo, recordBotHlRequest, StrategyMetrics } from "../platform/metrics";

// 行情归档采集 DO（SIGLA-1871，spec §6）：单例（名 = {@link ARCHIVE_COLLECTOR_NAME}），独占 HL 权重预算与采集进度。
// Cron 每 15 分钟调 `tick` 排任务；任务由 alarm 驱动、按每分钟 HL 权重预算分摊着跑（一轮 15m 约 180 币 × 20 权重，
// 要摊到几分钟）。只做装配：排期、补洞、聚合、对账、修订号都在 `@sigla/strategy/server`。只有 production 采集。
// 模拟部署的盘中检查（SIGLA-1878，spec §5）也在这里：各所有者 DO 报上名下部署的触发区间，alarm 每分钟（币多了每 6 秒）
// 拉 1m / 采样 allMids、集中比对、只唤醒碰到区间的所有者 DO。staging 也做（只为本环境的部署，预算取小的，不写归档）。
// 权重怎么分在 `weightShares`（有在盯的时候 15m 采集让出盘中那一份）。同一个 alarm 拨到两者里更早的那个。
// 监控（SIGLA-1886，spec §9）：每个打到 HL 的请求往 Bot 同环境的 dataset 写一条 `hl_request`（出口 colo 同 Bot 口径，红线由 Bot
// 的 cron 合并判定，ADR-0231 §3）；每轮采集写一条 `collection` 指标；每小时的告警检查经 `health` 取落后与对账情况。
// 行情流（SIGLA-2268）：production 经共享 realtime（ADR-0008）常驻一条 HL WebSocket，订阅全部币的 15m，15m 从流里取、不再打
// REST；保活、重连与重订归 SDK。有流时 alarm 至少每分钟一次（同步币表、剪旧推送，也让 DO 常驻）。流接手不了的根照旧走 REST；
// 流稳定之后 15m 采集让出 REST 份额给实盘账户读取。

export const ARCHIVE_COLLECTOR_NAME = "mainnet";

/** 有行情流时 alarm 至少每分钟一次（同步币表、剪掉旧推送）。 */
const STREAM_MAINTAIN_MS = 60_000;
/** alarm 的兜底间隔：先排到这么久之后再干活；抛错的段也按它重来（盘中检查的下一分钟）。 */
const ALARM_FALLBACK_MS = 60_000;
const ARCHIVE_ENRICHMENT_QUEUED = "archive_sig194_queued";

/** 行情流的状况进 Workers Logs（订阅被丢、推送解码不了；该币改走 REST）。 */
function logStreamProblem(problem: StreamProblem, interval = "15m"): void {
  console.warn(
    JSON.stringify({ event: `archive_stream_${problem.kind}`, coin: problem.coin, interval }),
  );
}

/** 告警 / 运营事件同时进 Workers Logs（结构化，只有币种、周期、时刻与计数）。 */
function logEvent(event: ArchiveEvent): void {
  console.warn(JSON.stringify({ ...event, event: `archive_${event.kind}` }));
}

export class ArchiveCollector extends DurableObject<Env> {
  private readonly state: CollectorStateRepository;
  /** 有活跃部署的币（K 线收盘时先抓）：production 的所有者 DO 报上来（SIGLA-1877）。 */
  private readonly deployedCoinsRegistry: DeployedCoinsRegistry;
  /** 盘中检查：各所有者报上来的监视与拉到的 1m（SIGLA-1878）。 */
  private readonly intrabar: IntrabarStateRepository;
  /**
   * `wakeAt` 要过、还没被 alarm 收尾吃掉的最早唤醒。alarm 期间（drain 等 HL REST 时）RPC 注册的 watch / 采集唤醒若晚于兜底拍，
   * `wakeAt` 不会改 alarm；没它的话 `runAlarm` 收尾按各段回报（可能全 null）把 alarm 撤掉，盘中检查不触发（SIG-52 review #2）。
   */
  private wakeRequestedAt: number | null = null;
  private readonly hl: HlMarketDataPort;
  /** 行情流（SIGLA-2268）：只有 production 采集有。 */
  private readonly stream: HlCandleStream | null;
  private readonly minuteStream: HlCandleStream | null;
  private readonly minuteArchive: MinuteArchiveBuffer;
  private minuteCapturedThrough = -1;
  /** staging 给 1m / 5m 部署按需拉到的近期 1m（SIG-206，只在内存里，重启即空）。 */
  private readonly minuteFeed = new Map<string, MinuteFeedEntry>();
  private readonly minuteFeedInflight = new Map<string, Promise<unknown>>();
  private readonly predictedFunding: PredictedFundingBuffer | null;
  private readonly assetCtx: { collector: AssetCtxCollector; stream: HlAssetCtxStream } | null;
  private draining: Promise<DrainResult> | null = null;
  private checking: Promise<IntrabarTickResult> | null = null;
  /** 本实例的出口 colo（HL 红线按它分组）与指标写入器（SIGLA-1886）。 */
  private readonly colo = new EgressColo();
  private readonly metrics: StrategyMetrics;
  /** 上次写 `collection` 指标以来打到 HL 的权重与记下的补不回的缺口。 */
  private hlWeightSinceReport = 0;
  private gapsSinceReport = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    try {
      migrateStrategySchema(ctx.storage, ARCHIVE_COLLECTOR_SCHEMA_MIGRATIONS, () => new Date());
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "archive_collector_migration_failed",
          error: error instanceof Error ? error.name : "unknown",
        }),
      );
      throw error;
    }
    const repository = createSqliteCollectorRepository(ctx.storage.sql);
    this.state = {
      ...repository,
      recordEvent: (event) => {
        repository.recordEvent(event);
        logEvent(event);
        if (event.kind === "gap_unrecoverable") this.gapsSinceReport += 1;
      },
    };
    this.deployedCoinsRegistry = createSqliteDeployedCoinsRegistry(ctx.storage);
    this.intrabar = createSqliteIntrabarRepository(ctx.storage);
    this.metrics = new StrategyMetrics(env.STRATEGY_METRICS, "collector");
    this.hl = createMainnetMarketData((request) => {
      this.hlWeightSinceReport += request.weight;
      recordBotHlRequest(env.BOT_METRICS, this.colo.current(), request);
    });
    const channels = isArchiveCollector(env) ? createMainnetArchiveChannels() : null;
    this.stream =
      channels === null
        ? null
        : new HlCandleStream(channels.candles, () => Date.now(), logStreamProblem);
    this.minuteStream =
      channels === null
        ? null
        : new HlCandleStream(
            channels.candles,
            () => Date.now(),
            (problem) => logStreamProblem(problem, "1m"),
            "1m",
          );
    this.minuteArchive = createSqliteMinuteArchive(ctx.storage);
    if (channels === null) {
      this.assetCtx = null;
    } else {
      const collector = new AssetCtxCollector({
        state: createSqliteAssetCtxRepository(ctx.storage.sql),
        writer: createAssetCtxArchiveWriter((key, value) =>
          putNewArchiveChunk(env.MARKET_ARCHIVE, key, value),
        ),
        now: () => Date.now(),
      });
      this.assetCtx = {
        collector,
        stream: new HlAssetCtxStream(channels.assetCtx, (frame) => collector.record(frame)),
      };
    }
    this.predictedFunding =
      channels === null ? null : createSqlitePredictedFundingBuffer(ctx.storage);
  }

  /** 每次唤醒各造一个写端：修订清单只在一次唤醒内缓存（本 DO 是唯一写者）。 */
  private deps(): CollectorDeps {
    const bucket = r2ChunkBucket(this.env.MARKET_ARCHIVE);
    const shares = this.shares();
    return {
      hl: this.hl,
      archive: createChunkedArchive(bucket),
      writer: createArchiveWriter(bucket),
      state: this.state,
      deployed: this.deployedCoinsRegistry,
      // 1m 判断周期（SIG-206）：已写进归档的 1m 范围随覆盖范围索引一起写，回测与 staging 按它读
      minuteCoverage: () => minuteArchiveCoverage(this.minuteArchive.states()),
      ...(this.stream === null ? {} : { stream: this.stream }),
      ...(this.assetCtx === null ? {} : { assetCtx: this.assetCtx.collector }),
      now: () => Date.now(),
      weightPerMinute: shares.collection,
      totalWeightPerMinute: shares.total,
    };
  }

  /** 这一刻的权重怎么分（规则在 `weightShares`）：看角色、有没有在盯的部署、行情流稳不稳。 */
  private shares(): WeightShares {
    const now = Date.now();
    const role = isArchiveCollector(this.env) ? "collector" : "reader";
    const streaming = this.stream !== null && streamSteady(this.stream.status().onlineSince, now);
    return weightShares(role, intrabarWatching(this.intrabar, now), streaming);
  }

  /** 盘中检查的装配：production 写 1m 归档；staging 只为本环境的部署检查，不写。 */
  private intrabarDeps(): IntrabarDeps {
    const owners = this.env.STRATEGY_OWNER;
    return {
      hl: this.hl,
      state: this.intrabar,
      collectorState: this.state,
      owners: {
        check: (owner, request) => owners.get(owners.idFromString(owner)).checkIntrabar(request),
      },
      archiveMinutes: isArchiveCollector(this.env),
      now: () => Date.now(),
      shares: this.shares(),
    };
  }

  /** 发布交替时旧版 StrategyOwner 仍调用此方法，按原有的整份额度判。 */
  reserveAccountRead(weight: number): boolean {
    return this.reserveLiveAccountRead(weight, true).ok;
  }

  /** 账户读取共用节流账；普通读取给停止留出基础对账额度。 */
  reserveLiveAccountRead(weight: number, stop: boolean) {
    const now = Date.now();
    const budget: BudgetDecision = checkBudget(
      this.state.spendsSince(now - WEIGHT_WINDOW_MS),
      now,
      weight,
      this.shares().total + (stop ? LIVE_STOP_WEIGHT_RESERVE : 0),
    );
    if (!budget.ok) return budget;
    const id = this.state.recordSpend({ at: now, weight, source: "account" });
    return { ...budget, id };
  }

  settleLiveAccountRead(id: number, weight: number): void {
    this.state.settleSpend(id, weight);
  }

  recordLiveAccountReadExtra(weight: number): void {
    this.state.recordSpend({ at: Date.now(), weight, source: "account" });
  }

  /** Cron 唤醒：按计划时刻排任务，并把 alarm 拨到最早的到期时刻。非采集环境（staging / 本地）什么都不做。 */
  async tick(scheduledTime: number): Promise<void> {
    if (!isArchiveCollector(this.env)) return;
    // 同一事务记排队标记与任务；DO 重启后不重复排，无需改 SQLite schema。
    this.ctx.storage.transactionSync(() => {
      const kv = this.ctx.storage.kv;
      if (kv.get(ARCHIVE_ENRICHMENT_QUEUED) === true) return;
      scheduleArchiveEnrichment(this.state);
      kv.put(ARCHIVE_ENRICHMENT_QUEUED, true);
    });
    this.syncStream();
    await this.wakeAt(await scheduleCollection(this.deps(), scheduledTime));
  }

  /**
   * 采集健康度（每小时的告警检查调，SIGLA-1886）：15m 落后情况 + 最近一小时的对账不一致。不采集的环境
   *（staging / 本地）回 null——它读的是 production 的归档，落后与对账归 production 报。
   */
  health(now: number): CollectionHealth | null {
    return isArchiveCollector(this.env)
      ? {
          ...collectionHealth(this.state, now, this.stream?.status() ?? null),
          assetCtxStalledMs: this.assetCtx?.collector.stalledMs(now) ?? 0,
        }
      : null;
  }

  /**
   * 先排后干（ADR-0330 §2）：`runAlarm` 先把 alarm 设到一分钟后，再逐段干活——任一段抛错这条链都不断。各段回报自己的下次
   * 时刻，最后拨到最早的那个；抛错的段按兜底一分钟后重来。
   */
  override async alarm(): Promise<void> {
    const startedAt = Date.now();
    let processed = 0;
    await runAlarm(this.ctx.storage, {
      fallbackMs: ALARM_FALLBACK_MS,
      tasks: [
        {
          // 先确认出口 colo：`hl_request` 要按它分组（拿不到记 unknown，不挡采集）。
          name: "colo_probe",
          run: async () => {
            await this.colo.probe();
            return null;
          },
        },
        {
          // 盘中检查出了意外也别挡住后面的 15m 采集：记日志，一分钟后再来。
          name: "intrabar",
          run: async () => {
            const result = await this.intrabarTick().catch((error: unknown) => {
              logEvent({
                at: Date.now(),
                kind: "intrabar_failed",
                coin: null,
                interval: null,
                detail: { stage: "tick", error: error instanceof Error ? error.name : "unknown" },
              });
              return { woken: 0, nextWakeAt: Date.now() + ALARM_FALLBACK_MS };
            });
            return result.nextWakeAt;
          },
        },
        {
          name: "drain",
          run: async () => {
            this.syncStream();
            const drained = await this.drain();
            processed = drained.processed;
            return drained.nextWakeAt === null ? null : Math.max(drained.nextWakeAt, Date.now());
          },
        },
        {
          name: "predicted_fundings",
          run: () =>
            this.predictedFunding === null
              ? null
              : runPredictedFundingTick({
                  hl: this.hl,
                  buffer: this.predictedFunding,
                  state: this.state,
                  shares: this.shares(),
                  now: Date.now,
                  putIfAbsent: (key, value) =>
                    putNewArchiveChunk(this.env.MARKET_ARCHIVE, key, value),
                }),
        },
        {
          name: "asset_ctx",
          run: async () => {
            await this.assetCtx?.collector.flush();
            return null;
          },
        },
        {
          name: "minute_archive",
          run: () => this.minuteArchiveTick(),
        },
        {
          // 有流时 alarm 至少每分钟一次（同步币表、剪旧推送，也让 DO 常驻）。
          name: "stream_maintain",
          run: () => (this.stream === null ? null : Date.now() + STREAM_MAINTAIN_MS),
        },
        {
          // 最后一段：并进干活期间 `wakeAt` 要过的唤醒——收尾只往前挪、永不删。不晚于本拍开始的那些已由本拍兑现。
          name: "wake_requests",
          run: () => {
            const at = this.wakeRequestedAt;
            this.wakeRequestedAt = null;
            return at === null || at <= startedAt ? null : at;
          },
        },
      ],
    });
    if (processed > 0) this.reportCollection(processed, Date.now() - startedAt);
  }

  /** 行情流跟上币表（新币订阅、下架退订）。连不上不挡采集：15m 照旧走 REST。 */
  private syncStream(): void {
    if (this.stream === null) return;
    const coins = this.state.activeCoins();
    this.stream.setCoins(coins);
    this.minuteStream?.setCoins(coins);
    this.assetCtx?.stream.start();
    this.assetCtx?.collector.requestUniverse(this.state);
  }

  private minuteArchiveTick(): Promise<number> | null {
    if (this.minuteStream === null) return null;
    return runMinuteCollection({
      buffer: this.minuteArchive,
      hl: this.hl,
      state: this.state,
      stream: this.minuteStream,
      shares: this.shares(),
      now: Date.now,
      publish: ({ coin, hour, rows }) => {
        const { key, value } = minuteHourChunk(coin, hour, rows);
        return putNewArchiveChunk(this.env.MARKET_ARCHIVE, key, value);
      },
    });
  }

  private captureClosedMinutes(): void {
    if (this.minuteStream === null) return;
    const now = Date.now();
    const through = settledMinute(now);
    if (through <= this.minuteCapturedThrough) return;
    captureMinuteStream(
      { buffer: this.minuteArchive, state: this.state, stream: this.minuteStream },
      now,
    );
    this.minuteCapturedThrough = through;
  }

  /** 跑完一轮采集任务：写一条 `collection` 指标（权重含这期间的盘中检查）。 */
  private reportCollection(processed: number, alarmMs: number): void {
    const lag = collectionHealth(this.state, Date.now());
    this.metrics.collection({
      processed,
      hlWeight: this.hlWeightSinceReport,
      laggingCoins: lag.laggingCoins,
      maxLagBars: lag.maxLagBars,
      gaps: this.gapsSinceReport,
      lagMs: lag.maxLagMs,
      // 容量信号（ADR-0330 §6）：拆分触发线见 apps/strategy/README.md「监控与告警」。
      alarmMs,
      watchCount: this.intrabar.watchesSince(Date.now()).length,
      deployedOwners: this.deployedCoinsRegistry.deployedOwners(),
    });
    this.hlWeightSinceReport = 0;
    this.gapsSinceReport = 0;
  }

  /** 跑一轮盘中检查（alarm 调；测试也直接调）。同一时刻只跑一轮。 */
  intrabarTick(): Promise<IntrabarTickResult> {
    this.checking ??= Promise.resolve()
      .then(() => {
        this.captureClosedMinutes();
        return runIntrabarCheck(this.intrabarDeps());
      })
      .finally(() => {
        this.checking = null;
      });
    return this.checking;
  }

  /** 跑一轮到期任务（alarm 调；测试也直接调）。同一时刻只跑一轮。非采集环境（staging / 本地）一律不写。 */
  drain(): Promise<DrainResult> {
    if (!isArchiveCollector(this.env)) return Promise.resolve({ processed: 0, nextWakeAt: null });
    this.draining ??= drainCollection(this.deps()).finally(() => {
      this.draining = null;
    });
    return this.draining;
  }

  /**
   * 所有者 DO 报上名下部署的情况（整组替换，空组 = 没有了）：在跑的币（15m 先抓）与正在走的那根里的触发区间。有在盯的就把
   * alarm 拨到下一轮盘中检查。
   */
  async replaceDeployments(owner: string, report: DeploymentReport): Promise<void> {
    this.deployedCoinsRegistry.replace(owner, report.coins);
    this.intrabar.replaceWatches(owner, report.watches);
    if (report.watches.length > 0) {
      const nextCheckAt = this.minuteStream === null ? nextMinuteCheckAt : nextMinuteCaptureAt;
      await this.wakeAt(nextCheckAt(Date.now()));
    }
  }

  /**
   * 1m / 5m 部署要的近期 1m（SIG-206，所有者 DO 推进时调）：`from` 起已收盘的原生 1m。production 只读连续 1m 缓冲、不打 HL；
   * staging 按需拉 HL（计入盘中同一本权重账，预算不够这次就不拉）。
   */
  recentMinutes(coin: string, from: number): ReturnType<typeof serveRecentMinutes> {
    return serveRecentMinutes(
      {
        archiveMinutes: isArchiveCollector(this.env),
        buffer: this.minuteArchive,
        hl: this.hl,
        collectorState: this.state,
        shares: this.shares(),
        cache: this.minuteFeed,
        inflight: this.minuteFeedInflight,
        now: () => Date.now(),
      },
      coin,
      from,
    );
  }

  /** 部署读取还未写入 R2 的两小时缓冲，只出已收盘分钟。 */
  recentMarketMinutes(
    coin: string,
    source: MarketMinuteSource,
    from: number,
    to: number,
  ): MarketMinuteRow[] {
    const closedAt = assetCtxMinuteStart(Date.now());
    const start = Math.max(from, closedAt - MARKET_MINUTE_BUFFER_MS);
    const end = Math.min(to, closedAt);
    if (start >= end) return [];
    if (source === "assetCtx") {
      return (this.assetCtx?.collector.recent(coin, start, end) ?? []).map((sample) => ({
        source,
        sample,
      }));
    }
    return (this.predictedFunding?.recent(coin, start, end) ?? []).map((sample) => ({
      source,
      sample,
    }));
  }

  /** 当前有活跃部署的币（所有所有者的并集）。 */
  deployedCoins(): Promise<readonly string[]> {
    return this.deployedCoinsRegistry.deployedCoins();
  }

  /** 最近的告警 / 运营事件（新的在前）：对账不一致、补不回来的缺口、数据更正、请求失败。 */
  recentEvents(limit = 50): ArchiveEvent[] {
    return this.state.recentEvents(Math.min(Math.max(limit, 1), 500));
  }

  private async wakeAt(at: number | null): Promise<void> {
    if (at === null) return;
    const target = Math.max(at, Date.now());
    this.wakeRequestedAt =
      this.wakeRequestedAt === null ? target : Math.min(this.wakeRequestedAt, target);
    const current = await this.ctx.storage.getAlarm();
    if (current === null || current > target) await this.ctx.storage.setAlarm(target);
  }
}
