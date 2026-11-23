import {
  AGGREGATED_INTERVALS,
  aggregateFrom,
  BASE_INTERVAL,
  bucketStart,
  isClosed,
  type AggregatedInterval,
} from "../../domain/archive/aggregation";
import {
  backfillJobs,
  CLOSE_SETTLE_MS,
  fundingRetryAt,
  JOB_PRIORITY,
  jobsForTick,
  type CollectionJob,
} from "../../domain/archive/collectionJobs";
import {
  acceptCandles,
  acceptFunding,
  candleFetchStart,
  fundingFetchStart,
  needsNativeFill,
} from "../../domain/archive/continuity";
import {
  coverageOf,
  type MinuteSeriesCoverage,
  type SeriesCursor,
  type SeriesId,
} from "../../domain/archive/coverage";
import { reconcileCandles } from "../../domain/archive/reconciliation";
import {
  closedBarsFromStream,
  streamServes,
  type StreamedBars,
} from "../../domain/archive/streamCandles";
import {
  CANDLE_SNAPSHOT_LIMIT,
  checkShare,
  COLLECTOR_WEIGHT_PER_MINUTE,
  hlInfoWeight,
  TIME_RANGE_PAGE_LIMIT,
  WEIGHT_WINDOW_MS,
} from "../../domain/archive/throttle";
import type { ArchiveCandle } from "../../domain/value-objects/marketData";
import { TIMEFRAME_MS, type ArchivedTimeframe } from "../../domain/value-objects/timeframe";
import type { MarketArchive } from "../ports";
import type { AssetCtxCollector } from "./assetCtxCollector";
import { enrichmentWeight, runArchiveEnrichment } from "./enrichArchive";
import { metered } from "./metered";
import {
  HlRequestError,
  type ArchiveEvent,
  type ArchiveWriter,
  type CandleStreamPort,
  type CollectorStateRepository,
  type DeployedCoinsPort,
  type HlMarketDataPort,
  type StoredJob,
} from "./ports";

// 行情归档采集（spec §6）：Cron 唤醒 → 排任务（`scheduleCollection`）→ 采集 DO 用 alarm 按 HL 权重预算分摊着跑
//（`drainCollection`）。只采 mainnet、只采主 DEX perp。每个任务只打一次 HL；写入只追加，更正走新修订。
// 15m 优先从行情流取（SIGLA-2268）：流覆盖得了就不打 HL、不占权重；覆盖不了（断线重连、刚上线、新币）照旧走 REST。

export interface CollectorDeps {
  readonly hl: HlMarketDataPort;
  /** 读归档：聚合时读 15m，对账时读已归档的长周期。 */
  readonly archive: MarketArchive;
  readonly writer: ArchiveWriter;
  readonly state: CollectorStateRepository;
  readonly deployed: DeployedCoinsPort;
  /** 行情流（SIGLA-2268）；没有就 15m 全走 REST（staging、本地、测试缺省）。 */
  readonly stream?: CandleStreamPort;
  readonly assetCtx?: Pick<AssetCtxCollector, "setUniverse">;
  /** 各币已写进归档的 1m 范围（SIG-206，`minuteArchiveCoverage`）：重写覆盖范围索引时一并写进去；没有就不写 1m。 */
  readonly minuteCoverage?: () => readonly MinuteSeriesCoverage[];
  readonly now: () => number;
  /** 15m 采集每分钟能用的那一份，缺省 {@link COLLECTOR_WEIGHT_PER_MINUTE}（有在盯的部署时让出盘中那一份，`weightShares`）。 */
  readonly weightPerMinute?: number;
  /** 采集与盘中检查合计的每分钟预算（同一本账），缺省 {@link COLLECTOR_WEIGHT_PER_MINUTE}。 */
  readonly totalWeightPerMinute?: number;
}

export interface DrainResult {
  /** 本次跑完的任务数（含失败后重排的）。 */
  readonly processed: number;
  /** 下次该唤醒的时刻；队空为 null。 */
  readonly nextWakeAt: number | null;
}

/**
 * 单次唤醒最多跑的任务数（Worker 单次调用的子请求与时长都有上限）。走 REST 时预算通常先用完；15m 从行情流取不占预算
 *（SIGLA-2268），一轮 180 来个币会挤进同一次唤醒，每个任务还有几次 R2 读写，所以压到 60，剩下的立即再唤醒接着跑。
 */
const MAX_JOBS_PER_DRAIN = 60;
/** 对账时归档还没收录到那天，最多再等几次（每次 15 分钟）。 */
const RECONCILE_MAX_WAITS = 8;
/** 失败重试退避上限。 */
const MAX_BACKOFF_MS = 30 * 60_000;
/** 一次对账事件里最多列出的不一致条目。 */
const MISMATCH_DETAIL_LIMIT = 20;

const BASE_SERIES: SeriesId = { kind: "candles", interval: BASE_INTERVAL };
const FUNDING_SERIES: SeriesId = { kind: "funding" };

type JobOutcome =
  | { readonly status: "done"; readonly changed: boolean }
  /** 稍后再跑同一任务：分页没拉完（不计次）或等待前置条件（计次）。 */
  | {
      readonly status: "later";
      readonly dueAt: number;
      readonly changed: boolean;
      readonly countsAsAttempt: boolean;
      readonly nextJob?: CollectionJob;
    };

/** Cron 唤醒：按计划时刻排任务，返回最早的到期时刻（DO 据此设 alarm）。 */
export async function scheduleCollection(
  deps: CollectorDeps,
  scheduledTime: number,
): Promise<number | null> {
  const deployedCoins = new Set(await deps.deployed.deployedCoins());
  deps.state.enqueue(
    jobsForTick({
      scheduledTime,
      coins: deps.state.activeCoins(),
      deployedCoins,
      isReconciled: (coin, interval, day) => deps.state.isReconciled(coin, interval, day),
    }),
  );
  return deps.state.earliestDue();
}

/** 跑到期的任务，直到队空、预算用完或达到单次上限；有序列变动就重写覆盖范围索引。 */
export async function drainCollection(deps: CollectorDeps): Promise<DrainResult> {
  const limits = {
    source: "collection",
    share: deps.weightPerMinute ?? COLLECTOR_WEIGHT_PER_MINUTE,
    total: deps.totalWeightPerMinute ?? COLLECTOR_WEIGHT_PER_MINUTE,
  } as const;
  let processed = 0;
  let changed = false;
  let nextWakeAt: number | null = null;
  for (;;) {
    if (processed >= MAX_JOBS_PER_DRAIN) {
      nextWakeAt = deps.now();
      break;
    }
    const now = deps.now();
    const job = deps.state.nextDueJob(now);
    if (job === null) {
      nextWakeAt = deps.state.earliestDue();
      break;
    }
    const isEnrichment = job.job.kind === "enrich";
    const regularDue = isEnrichment ? deps.state.earliestDue(JOB_PRIORITY.enrichBase) : null;
    // 收盘后的结算等待期间留给马上要跑的实时任务。
    if (regularDue !== null && regularDue <= now + CLOSE_SETTLE_MS) {
      nextWakeAt = regularDue;
      break;
    }
    // 不打 HL 的任务（15m 从行情流取）不过预算闸：窗口里已经花超了也照跑。
    const estimate = estimateWeight(deps, job.job, now);
    if (estimate > 0) {
      const spent = deps.state.spendsSince(now - WEIGHT_WINDOW_MS);
      const decision = checkShare(spent, now, estimate, limits);
      if (!decision.ok) {
        nextWakeAt = Math.min(decision.retryAt, regularDue ?? Infinity);
        break;
      }
    }
    processed += 1;
    const result = await runSafely(deps, job, now);
    changed = changed || result.changed;
    if (result.pauseUntil !== null) {
      nextWakeAt = result.pauseUntil;
      break;
    }
    // 一轮最多写一批历史分块，回到 alarm 先跑盘中检查。
    if (isEnrichment) {
      nextWakeAt = deps.state.earliestDue();
      break;
    }
  }
  if (changed) {
    const active = new Set(deps.state.activeCoins());
    await deps.writer.writeCoverage(
      coverageOf(deps.state.allSeries(), deps.minuteCoverage?.() ?? []).map((market) =>
        active.has(market.coin) ? market : { ...market, active: false },
      ),
      deps.now(),
    );
  }
  return { processed, nextWakeAt };
}

async function runSafely(
  deps: CollectorDeps,
  job: StoredJob,
  now: number,
): Promise<{ readonly changed: boolean; readonly pauseUntil: number | null }> {
  try {
    const outcome = await runJob(deps, job, now);
    if (outcome.status === "done") deps.state.completeJob(job.key);
    else {
      const attempts = outcome.countsAsAttempt ? job.attempts + 1 : 0;
      deps.state.rescheduleJob(job.key, outcome.dueAt, attempts, outcome.nextJob);
    }
    return { changed: outcome.changed, pauseUntil: null };
  } catch (error) {
    const attempts = job.attempts + 1;
    const backoff = Math.min(MAX_BACKOFF_MS, 60_000 * 2 ** (attempts - 1));
    deps.state.rescheduleJob(job.key, now + backoff, attempts);
    record(deps, now, "collect_failed", job.job, {
      job: job.key,
      attempts,
      error: error instanceof Error ? error.name : "unknown",
      status: error instanceof HlRequestError ? error.status : null,
    });
    // 被 HL 限流：整个队列停一个窗口，别接着撞。
    const rateLimited = error instanceof HlRequestError && error.rateLimited;
    return { changed: false, pauseUntil: rateLimited ? now + WEIGHT_WINDOW_MS : null };
  }
}

function runJob(deps: CollectorDeps, stored: StoredJob, now: number): Promise<JobOutcome> {
  const { job } = stored;
  switch (job.kind) {
    case "universe":
      return runUniverse(deps, now);
    case "candles":
      return runCandles(deps, job.coin, job.interval, now);
    case "funding":
      return runFunding(deps, job.coin, now);
    case "enrich":
      return runArchiveEnrichment(deps, job, now).then((next) =>
        next === null
          ? { status: "done", changed: false }
          : {
              status: "later",
              dueAt: next.dueAt,
              changed: false,
              countsAsAttempt: false,
              nextJob: next.job,
            },
      );
    case "reconcile":
      return runReconcile(deps, job.coin, job.interval, job.day, stored.attempts, now);
  }
}

function record(
  deps: CollectorDeps,
  at: number,
  kind: ArchiveEvent["kind"],
  job: CollectionJob | { readonly coin: string; readonly interval?: ArchivedTimeframe },
  detail: Record<string, unknown>,
): void {
  const coin = "coin" in job ? job.coin : null;
  const interval = "interval" in job && job.interval !== undefined ? job.interval : null;
  deps.state.recordEvent({ at, kind, coin, interval, detail });
}

/** 请求前的权重预估：按游标推算这次大概返回多少条。 */
function estimateWeight(deps: CollectorDeps, job: CollectionJob, now: number): number {
  switch (job.kind) {
    case "universe":
      return hlInfoWeight("meta", 0);
    case "candles": {
      const cursor = deps.state.series(job.coin, { kind: "candles", interval: job.interval });
      if (streamed(deps, job.coin, job.interval, cursor, now) !== null) return 0;
      const step = TIMEFRAME_MS[job.interval];
      const span = cursor === null ? Infinity : now - candleFetchStart(cursor, job.interval);
      const expected =
        span === Infinity ? CANDLE_SNAPSHOT_LIMIT : (span - (span % step)) / step + 1;
      return hlInfoWeight("candleSnapshot", Math.min(CANDLE_SNAPSHOT_LIMIT, Math.max(0, expected)));
    }
    case "funding": {
      const cursor = deps.state.series(job.coin, FUNDING_SERIES);
      const hour = TIMEFRAME_MS["1h"];
      const span = cursor === null ? Infinity : now - fundingFetchStart(cursor);
      const expected =
        span === Infinity ? TIME_RANGE_PAGE_LIMIT : (span - (span % hour)) / hour + 1;
      return hlInfoWeight("fundingHistory", Math.min(TIME_RANGE_PAGE_LIMIT, Math.max(0, expected)));
    }
    case "enrich":
      return enrichmentWeight(job);
    case "reconcile":
      return hlInfoWeight("candleSnapshot", TIMEFRAME_MS["1d"] / TIMEFRAME_MS[job.interval]);
  }
}

/**
 * 刷新主 DEX perp 列表：先写归档里的市场参数（变了生成新修订）、给新币排一次性回补，最后才落币表——中途失败重跑时
 * 还能认出同一批新币（写市场参数是幂等的）。
 */
async function runUniverse(deps: CollectorDeps, now: number): Promise<JobOutcome> {
  const universe = await metered(deps.state, "collection", "meta", now, () =>
    deps.hl.perpMarkets(),
  );
  deps.assetCtx?.setUniverse(universe.map((market) => market?.coin ?? null));
  const markets = universe.filter((market) => market !== null);
  const previouslyActive = new Set(deps.state.activeCoins());
  const { added, changed } = deps.state.diffMarkets(markets);
  const touched = new Set([...added, ...changed]);
  for (const market of markets) {
    if (!touched.has(market.coin)) continue;
    const result = await deps.writer.putMarket(market);
    if (result === "revised") {
      record(deps, now, "market_revised", market, {
        szDecimals: market.szDecimals,
        maxLeverage: market.maxLeverage,
        marginTierCount: market.marginTiers.length,
      });
    }
  }
  for (const coin of added) deps.state.enqueue(backfillJobs(coin, now));
  deps.state.syncMarkets(markets, now);
  const active = deps.state.activeCoins();
  return {
    status: "done",
    changed:
      active.length !== previouslyActive.size || active.some((coin) => !previouslyActive.has(coin)),
  };
}

/** 从游标起抓原生 K 线并追加；15m 追加后顺带把长周期能聚合的桶聚合出来。 */
async function runCandles(
  deps: CollectorDeps,
  coin: string,
  interval: ArchivedTimeframe,
  now: number,
): Promise<JobOutcome> {
  const id: SeriesId = { kind: "candles", interval };
  const cursor = deps.state.series(coin, id);
  const fetched =
    (await streamedCandles(deps, coin, interval, cursor, now)) ??
    (await metered(deps.state, "collection", "candleSnapshot", now, () =>
      deps.hl.candles(coin, interval, candleFetchStart(cursor, interval), now),
    ));
  const accepted = acceptCandles({ cursor, interval, fetched, now });
  for (const gap of accepted.gaps) {
    record(deps, now, "gap_unrecoverable", { coin, interval }, { from: gap.from, to: gap.to });
  }
  let changed = false;
  if (accepted.cursor !== null && accepted.rows.length > 0) {
    await deps.writer.appendCandles(coin, interval, accepted.rows);
    deps.state.saveSeries(coin, id, accepted.cursor, now);
    changed = true;
  }
  if (interval === BASE_INTERVAL) changed = (await aggregateLonger(deps, coin, now)) || changed;
  if (accepted.cursor === null) {
    // 刚上线的币还没有收盘的 K 线：等当前这根收盘再来。
    const step = TIMEFRAME_MS[interval];
    return {
      status: "later",
      dueAt: bucketStart(now, interval) + step + CLOSE_SETTLE_MS,
      changed,
      countsAsAttempt: false,
    };
  }
  return { status: "done", changed };
}

/** 行情流此刻能接手这个序列（15m，规则见 `streamServes`）时，流里这个币的样子；否则 null（走 REST）。 */
function streamed(
  deps: CollectorDeps,
  coin: string,
  interval: ArchivedTimeframe,
  cursor: SeriesCursor | null,
  now: number,
): StreamedBars | null {
  if (interval !== BASE_INTERVAL || deps.stream === undefined) return null;
  const bars = deps.stream.bars(coin);
  return streamServes({ cursor, interval, stream: bars, now }) ? bars : null;
}

/**
 * 从行情流取游标之后已收盘的 15m（没成交的根按前收补，前收读归档）；接手不了回 null，调用方改走 REST。流的样子在读归档之前
 * 取好：读的时候断线也不影响已经收到的根。预估权重时同一判定已按 0 放行，这里的 REST 回退只剩「归档里读不到游标那根」，
 * 游标就是按归档推进的，实际到不了。
 */
async function streamedCandles(
  deps: CollectorDeps,
  coin: string,
  interval: ArchivedTimeframe,
  cursor: SeriesCursor | null,
  now: number,
): Promise<readonly ArchiveCandle[] | null> {
  const bars = streamed(deps, coin, interval, cursor, now);
  if (bars === null || cursor === null) return null;
  const last = await deps.archive.candles(
    coin,
    interval,
    cursor.last,
    cursor.last + TIMEFRAME_MS[interval],
  );
  return closedBarsFromStream({
    cursor,
    interval,
    stream: bars,
    lastClose: last.rows.at(-1)?.close ?? null,
    now,
  });
}

/** 15m 追加后：1h / 4h / 1d 各自从游标起聚合齐全的桶；桶落在补不回来的 15m 缺口里就排一次原生抓取。 */
async function aggregateLonger(deps: CollectorDeps, coin: string, now: number): Promise<boolean> {
  const base = deps.state.series(coin, BASE_SERIES);
  if (base === null) return false;
  const until = base.last + TIMEFRAME_MS[BASE_INTERVAL];
  let changed = false;
  for (const interval of AGGREGATED_INTERVALS) {
    const id: SeriesId = { kind: "candles", interval };
    const cursor = deps.state.series(coin, id);
    // 原生回补还没跑：等它先定下游标（新币第一桶不齐，只能用 HL 原生的）。
    if (cursor === null) continue;
    if (needsNativeFill({ base, aggregated: cursor, interval })) {
      // 等下一桶收盘再抓（早抓只会拿到进行中的那根，白花权重）。
      const nextClose = cursor.last + 2 * TIMEFRAME_MS[interval] + CLOSE_SETTLE_MS;
      deps.state.enqueue([
        {
          job: { kind: "candles", coin, interval },
          priority: JOB_PRIORITY.backfill,
          dueAt: Math.max(now, nextClose),
        },
      ]);
      continue;
    }
    const from = cursor.last + TIMEFRAME_MS[interval];
    if (from + TIMEFRAME_MS[interval] > until) continue;
    const slice = await deps.archive.candles(coin, BASE_INTERVAL, from, until);
    const { candles } = aggregateFrom(slice.rows, interval, from, until);
    const last = candles.at(-1);
    if (last === undefined) continue;
    await deps.writer.appendCandles(coin, interval, candles);
    deps.state.saveSeries(coin, id, { ...cursor, last: last.time }, now);
    changed = true;
  }
  return changed;
}

/** 从游标起抓资金费（一页 500 条，满页就接着翻）。 */
async function runFunding(deps: CollectorDeps, coin: string, now: number): Promise<JobOutcome> {
  const cursor = deps.state.series(coin, FUNDING_SERIES);
  const fetched = await metered(deps.state, "collection", "fundingHistory", now, () =>
    deps.hl.funding(coin, fundingFetchStart(cursor), now),
  );
  const accepted = acceptFunding({ cursor, fetched });
  const changed = accepted.cursor !== null && accepted.rows.length > 0;
  if (changed) {
    await deps.writer.appendFunding(coin, accepted.rows);
    deps.state.saveSeries(coin, FUNDING_SERIES, accepted.cursor, now);
    if (fetched.length >= TIME_RANGE_PAGE_LIMIT) {
      return { status: "later", dueAt: now, changed: true, countsAsAttempt: false };
    }
  }
  // 有部署的币本小时的结算还没出：本小时内每分钟再抓（SIG-206，有上限）
  const retryAt = fundingRetryAt({
    deployed: (await deps.deployed.deployedCoins()).includes(coin),
    latest: (changed ? accepted.cursor : cursor)?.last ?? null,
    now,
  });
  if (retryAt !== null) return { status: "later", dueAt: retryAt, changed, countsAsAttempt: false };
  return { status: "done", changed };
}

/**
 * 某天的聚合 K 线与 HL 原生逐根对账：不一致只记告警事件（spec §9 / SIGLA-1871 验收），不自动改数据——更正走
 * `ArchiveWriter.correctCandles` 生成新修订，由人工确认后触发（避免只改长周期、15m 仍是旧值的跨周期不一致）。
 * 跑完比对（不论有没有不一致）即记为已对账；采集还没收录到那天就稍后再看，等满次数仍没收录则这一轮放弃、下个整点重排。
 */
async function runReconcile(
  deps: CollectorDeps,
  coin: string,
  interval: AggregatedInterval,
  day: number,
  attempts: number,
  now: number,
): Promise<JobOutcome> {
  const cursor = deps.state.series(coin, { kind: "candles", interval });
  if (cursor === null) {
    deps.state.markReconciled(coin, interval, day, now);
    return { status: "done", changed: false };
  }
  const dayEnd = day + TIMEFRAME_MS["1d"];
  const archivedThrough = cursor.last + TIMEFRAME_MS[interval];
  if (archivedThrough < dayEnd) {
    if (attempts < RECONCILE_MAX_WAITS) {
      return {
        status: "later",
        dueAt: now + TIMEFRAME_MS["15m"],
        changed: false,
        countsAsAttempt: true,
      };
    }
    record(deps, now, "reconcile_skipped", { coin, interval }, { day, archivedThrough });
    return { status: "done", changed: false };
  }
  const fetched = await metered(deps.state, "collection", "candleSnapshot", now, () =>
    deps.hl.candles(coin, interval, day, dayEnd - 1),
  );
  const native = fetched.filter((candle) => isClosed(candle, interval, now));
  const archived = await deps.archive.candles(coin, interval, day, dayEnd);
  const mismatches = reconcileCandles({
    archived: archived.rows,
    native,
    from: day,
    to: dayEnd,
    archivedThrough,
  });
  if (mismatches.length > 0) {
    record(
      deps,
      now,
      "reconcile_mismatch",
      { coin, interval },
      {
        day,
        count: mismatches.length,
        mismatches: mismatches.slice(0, MISMATCH_DETAIL_LIMIT),
      },
    );
  }
  deps.state.markReconciled(coin, interval, day, now);
  return { status: "done", changed: false };
}
