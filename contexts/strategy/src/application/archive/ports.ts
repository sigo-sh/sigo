import type { AggregatedInterval } from "../../domain/archive/aggregation";
import type { ScheduledJob } from "../../domain/archive/collectionJobs";
import type { MarketCoverage, SeriesCursor, SeriesId } from "../../domain/archive/coverage";
import type { IntrabarWatch, MinuteCoverage } from "../../domain/archive/intrabarWatch";
import type { PredictedFundingMarket } from "../../domain/archive/predictedFunding";
import type { StreamedBars } from "../../domain/archive/streamCandles";
import type { WeightSpend } from "../../domain/archive/throttle";
import type { IntrabarBand } from "../../domain/engine/intrabar";
import type { ArchiveCandle, FundingRate, MarketSpec } from "../../domain/value-objects/marketData";
import type { ArchivedTimeframe, Timeframe } from "../../domain/value-objects/timeframe";

// 行情归档采集的端口（spec §6）。实现：HL 读在 infrastructure/hyperliquid，归档写在 infrastructure/archive（R2 由
// apps/strategy 注入），采集状态在 infrastructure/sqlite（采集 DO 的 SQLite）。

/** HL 主 DEX perp 行情读（只读 mainnet）。返回原样的行，不做收盘判断与去重。 */
export interface HlMarketDataPort {
  /** 主 DEX perp 元数据；按 HL universe 顺序保留槽位，已下架的槽位为 null。 */
  perpMarkets(): Promise<(MarketSpec | null)[]>;
  /** `[startTime, endTime]`（两端都含）内的 K 线；HL 只给最近 5000 根，进行中的那根也会返回。 */
  candles(
    coin: string,
    interval: ArchivedTimeframe,
    startTime: number,
    endTime: number,
  ): Promise<ArchiveCandle[]>;
  /** `[startTime, endTime]` 内的资金费结算；一页最多 500 条（从最早的开始）。 */
  funding(coin: string, startTime: number, endTime: number): Promise<FundingRate[]>;
  /**
   * 盘中检查用的 1m（SIGLA-1878）：同 `candles`，周期 1m。没成交的分钟回不回 HL 文档没写明；盘中检查两种都按「这段时间拉过
   * 就算收录完整」处理，缺的分钟当没成交，所以不依赖它。
   */
  minuteCandles(coin: string, startTime: number, endTime: number): Promise<ArchiveCandle[]>;
  /** 主 DEX 全部币的中间价（币名 → 十进制字符串；也含现货，按币名取）。 */
  allMids(): Promise<Readonly<Record<string, string>>>;
  /** 主 DEX 各币的预测费率，保留各平台的上游空值。 */
  predictedFundings(): Promise<readonly PredictedFundingMarket[]>;
}

/** 行情流（SIGLA-2268）：采集 DO 常驻的 HL WebSocket 里各币 15m 的样子。 */
export interface CandleStreamPort {
  /** 某币 15m 在流里的样子；流没开、没订阅这个币为 null。 */
  bars(coin: string): StreamedBars | null;
}

/** HL 请求失败（HTTP 非 2xx / 超时 / 网络）。`status` 0 = 没拿到响应。 */
export class HlRequestError extends Error {
  readonly status: number;

  constructor(status: number, options?: { cause?: unknown }) {
    super(`hyperliquid info request failed with status ${status}`, options);
    this.name = "HlRequestError";
    this.status = status;
  }

  get rateLimited(): boolean {
    return this.status === 429;
  }
}

/** 行情归档写端（只追加；更正生成新修订）。 */
export interface ArchiveWriter {
  /** 追加已收盘的 K 线（升序）；每块只收比块内最后一根更晚的行。返回实际追加的根数。 */
  appendCandles(
    coin: string,
    interval: ArchivedTimeframe,
    rows: readonly ArchiveCandle[],
  ): Promise<number>;
  appendFunding(coin: string, rows: readonly FundingRate[]): Promise<number>;
  /** 写市场参数：与当前一致不写；首次写为修订 1；变了生成新修订。 */
  putMarket(market: MarketSpec): Promise<"unchanged" | "created" | "revised">;
  /** 更正：以给定的行替换（或补入）同时刻的行，涉及的分块整体另存为新修订。返回新修订号。 */
  correctCandles(
    coin: string,
    interval: ArchivedTimeframe,
    rows: readonly ArchiveCandle[],
  ): Promise<number>;
  /** 更正资金费，按结算时刻替换行，涉及的分块整体另存为新修订。 */
  correctFunding(coin: string, rows: readonly FundingRate[]): Promise<number>;
  /** 覆盖范围索引（可回测区间 API 读它；staging 只读同一份）。 */
  writeCoverage(markets: readonly MarketCoverage[], updatedAt: number): Promise<void>;
}

/** 可回测区间的读端（R2 里的覆盖范围索引）。 */
export interface ArchiveCoverageReader {
  /** 没有这个币 → null。等待收盘的引用可以另外查是否还在采集。 */
  market(
    coin: string,
    options?: { readonly includeInactive: boolean },
  ): Promise<MarketCoverage | null>;
}

export const ARCHIVE_EVENT_KINDS = [
  /** 聚合 K 线与 HL 原生对不上（spec §9 告警）。 */
  "reconcile_mismatch",
  /** 市场参数（szDecimals / maxLeverage / 保证金分档）变了，生成了新修订。 */
  "market_revised",
  /** 15m 缺口超出 HL 回溯窗口，补不回来。 */
  "gap_unrecoverable",
  /** 对账时归档还没收录到那一天（采集落后）。 */
  "reconcile_skipped",
  "collect_failed",
  /** 盘中检查（SIGLA-1878）：拉 1m / allMids、唤醒所有者 DO 或写 1m 归档失败。 */
  "intrabar_failed",
  "predicted_fundings_failed",
  /** staging 给 1m / 5m 部署拉近期 1m 时预算不够，这次没拉（SIG-206；每币每分钟最多一条）。 */
  "minute_feed_throttled",
] as const;

export type ArchiveEventKind = (typeof ARCHIVE_EVENT_KINDS)[number];

/** 采集的告警 / 运营事件：只含币种、周期、时刻与计数，不含任何用户信息。 */
export interface ArchiveEvent {
  readonly at: number;
  readonly kind: ArchiveEventKind;
  readonly coin: string | null;
  readonly interval: Timeframe | "1m" | null;
  readonly detail: Readonly<Record<string, unknown>>;
}

export interface StoredJob extends ScheduledJob {
  readonly key: string;
  readonly attempts: number;
}

/** 采集 DO 的状态（SQLite，单例 DO 独占，同步）。 */
export interface CollectorStateRepository {
  /** 正在采的币（主 DEX perp 列表里在交易的）。 */
  activeCoins(): string[];
  /** 与币表比：新出现的币、市场参数变了的币（只读）。 */
  diffMarkets(markets: readonly MarketSpec[]): {
    readonly added: string[];
    readonly changed: string[];
  };
  /** 用最新列表更新币表：新币加入、参数更新；不在列表里的币标记为停采。 */
  syncMarkets(markets: readonly MarketSpec[], now: number): void;
  series(coin: string, id: SeriesId): SeriesCursor | null;
  saveSeries(coin: string, id: SeriesId, cursor: SeriesCursor, now: number): void;
  allSeries(): { readonly coin: string; readonly id: SeriesId; readonly cursor: SeriesCursor }[];
  /** 排入任务：同键默认取更高优先级与更早到期时刻；keepExisting 保留已排任务的退避。 */
  enqueue(jobs: readonly ScheduledJob[], options?: { readonly keepExisting: true }): void;
  /** 已到期的任务里优先级最高、到期最早的一个。 */
  nextDueJob(now: number): StoredJob | null;
  /** 队里最早的到期时刻；队空为 null。 */
  earliestDue(beforePriority?: number): number | null;
  pendingJob(key: string): StoredJob | null;
  completeJob(key: string): void;
  /** 某币某周期某天是否已经对过账（对过账 = 跑完比对，不论有没有不一致）。 */
  isReconciled(coin: string, interval: AggregatedInterval, day: number): boolean;
  markReconciled(coin: string, interval: AggregatedInterval, day: number, now: number): void;
  rescheduleJob(key: string, dueAt: number, attempts: number, job?: ScheduledJob["job"]): void;
  spendsSince(since: number): WeightSpend[];
  recordSpend(spend: WeightSpend): number;
  settleSpend(id: number, weight: number): void;
  recordEvent(event: ArchiveEvent): void;
  recentEvents(limit: number): ArchiveEvent[];
}

/** 有活跃部署的币（K 线收盘时先抓）。 */
export interface DeployedCoinsPort {
  deployedCoins(): Promise<readonly string[]>;
}

/**
 * 采集 DO 里的「有活跃部署的币」登记（SIGLA-1877）：各所有者 DO 在启动 / 停止 / 推进部署时把名下在跑的币整组报上来，
 * 采集取所有所有者的并集。只有 production 的采集 DO 登记（staging 的部署读同一份归档，但报不到 production 的采集 DO）。
 */
export interface DeployedCoinsRegistry extends DeployedCoinsPort {
  /** 用这一组替换该所有者之前报的；空组 = 该所有者没有在跑的部署了。 */
  replace(owner: string, coins: readonly string[]): void;
  /** 有活跃部署的所有者数（容量信号，ADR-0330 §6）。 */
  deployedOwners(): number;
}

/** 所有者 DO 报给采集 DO 的名下部署情况（整组替换，SIGLA-1877 / SIGLA-1878）。 */
export interface DeploymentReport {
  /** 活跃部署（运行中 + 暂停中）用到的币：K 线收盘时先抓。 */
  readonly coins: readonly string[];
  /** 正在走的那根里有触发区间的部署：盘中检查按它比对。 */
  readonly watches: readonly IntrabarWatch[];
}

export interface OwnedWatch {
  /** 报上这条监视的所有者 DO（DO id），唤醒时按它找。 */
  readonly owner: string;
  readonly watch: IntrabarWatch;
}

/** 采集 DO 唤醒所有者 DO 做盘中检查（SIGLA-1878）。 */
export interface IntrabarCheckRequest {
  /** 碰到区间的部署与它们那根的开盘时刻。 */
  readonly watches: readonly { readonly deploymentId: string; readonly from: number }[];
  /** 币 → 这些部署那根开盘以来已收盘的 1m（升序、完整）。 */
  readonly minutes: Readonly<Record<string, readonly ArchiveCandle[]>>;
}

export interface IntrabarCheckResult {
  /**
   * 这一根接下来按什么比对：没触发的给出开盘之后的区间（开盘待定的由此定下来）；平掉了、或不是这一根了 → null（这一根不再
   * 唤醒，所有者会另报新的）。没列出的部署（在等资金费）维持原样。
   */
  readonly resolved: readonly {
    readonly deploymentId: string;
    readonly from: number;
    readonly band: IntrabarBand | null;
  }[];
}

export interface IntrabarOwnerPort {
  check(owner: string, request: IntrabarCheckRequest): Promise<IntrabarCheckResult>;
}

/** 采集 DO 里盘中检查的状态（SQLite，同步）：各所有者报上来的监视、拉到 / 采样合成的 1m 与它们收录到哪。 */
export interface IntrabarStateRepository {
  /** 用这一组替换该所有者之前报的；同一部署同一根已经由所有者算出区间的，不被「开盘待定」覆盖。 */
  replaceWatches(owner: string, watches: readonly IntrabarWatch[]): void;
  /** 所有者算出的区间（null = 这一根没有要盯的了）。 */
  resolveWatch(owner: string, deploymentId: string, from: number, band: IntrabarBand | null): void;
  /** 那根收盘晚于 `since` 的监视（含所有者答过「没有要盯的」那些）。 */
  watchesSince(since: number): OwnedWatch[];
  archiveMinuteCoverage(coin: string): MinuteCoverage | null;
  minuteCoverage(coin: string): MinuteCoverage | null;
  /** 写入（同一分钟覆盖）这些 1m，并记下收录到哪；`archive` = 要写进行情归档（production 拉到的 HL 原生 1m）。 */
  saveMinutes(
    coin: string,
    rows: readonly ArchiveCandle[],
    coverage: MinuteCoverage,
    archive: boolean,
  ): void;
  /** `[from, to)` 里的 1m（升序）。 */
  minutes(coin: string, from: number, to: number): ArchiveCandle[];
  /** 删掉早于 `before`、已写进归档或不用写的 1m（收录起点跟着后移）。 */
  pruneMinutes(before: number): void;
}
