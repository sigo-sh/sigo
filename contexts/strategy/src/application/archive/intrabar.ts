import { bucketStart } from "../../domain/archive/aggregation";
import { CLOSE_SETTLE_MS } from "../../domain/archive/collectionJobs";
import {
  candleFetchPlan,
  hasLevels,
  intrabarMode,
  KEEP_SAMPLING_MS,
  LAST_MINUTE_GRACE_MS,
  mergeMidSample,
  MIDS_SAMPLE_MS,
  MINUTE_MS,
  minuteOf,
  nextMinuteCheckAt,
  sampledCoverage,
  watchTriggered,
} from "../../domain/archive/intrabarWatch";
import {
  checkBudget,
  hlInfoWeight,
  WEIGHT_WINDOW_MS,
  type WeightShares,
} from "../../domain/archive/throttle";
import type { ArchiveCandle } from "../../domain/value-objects/marketData";
import { TIMEFRAME_MS } from "../../domain/value-objects/timeframe";
import { metered } from "./metered";
import { nextMinuteCaptureAt, settledMinute } from "./minuteCollector";
import {
  HlRequestError,
  type CollectorStateRepository,
  type HlMarketDataPort,
  type IntrabarOwnerPort,
  type IntrabarStateRepository,
  type OwnedWatch,
} from "./ports";

// 模拟部署的盘中检查在采集 DO 一侧（spec §5「盘中止损检查」，SIGLA-1878）：每分钟（币多了每 6 秒）一轮——
// 1. 按 1m 拉被盯的币（每个币从它那根开盘拉起、之后接着上次收录到的地方），放不进盘中那一份预算就改 allMids 采样合成 1m；
//    HL 请求计入采集同一本权重账（来源记「盘中」），请求前只受合计预算限制（优先于 15m 采集）；
// 2. 按币集中比对各部署报上来的触发区间，只唤醒碰到区间的部署（按所有者分组，带上那根开盘以来已收盘的 1m）；成交由所有者
//    DO 用引擎算，这里只是筛子。那根收盘后两分钟内还比（最后一分钟收盘后几秒才拿得到）；开盘以来收录不完整的先按 1m 补一次，
//    补不上就不比，留给收盘那一步兜底；
// 3. production 共用连续 1m 归档的 SQLite 缓冲；盘中 REST 拉到的原生 1m 也进这份缓冲。

export interface IntrabarDeps {
  readonly hl: Pick<HlMarketDataPort, "minuteCandles" | "allMids">;
  readonly state: IntrabarStateRepository;
  /** 采集同一本 HL 权重账与事件。 */
  readonly collectorState: Pick<
    CollectorStateRepository,
    "spendsSince" | "recordSpend" | "settleSpend" | "recordEvent"
  >;
  readonly owners: IntrabarOwnerPort;
  /** production 收录盘中 REST 拿到的原生 1m；staging 只暂存该环境的检查数据。 */
  readonly archiveMinutes: boolean;
  readonly now: () => number;
  /** 每分钟的权重怎么分（`weightShares`）：按 `intrabar` 选模式，请求前按 `total` 放行。 */
  readonly shares: WeightShares;
}

export interface IntrabarTickResult {
  /** 这一轮唤醒了几个所有者 DO。 */
  readonly woken: number;
  /** 下次该来的时刻；没有在盯的 = null（所有者再报监视时由外壳拨 alarm）。 */
  readonly nextWakeAt: number | null;
}

/** 收盘后多久以内的监视算「在盯」（allMids 接着采样的窗口；有区间、或开盘待定的）。 */
function watchedSince(deps: Pick<IntrabarDeps, "state">, now: number): OwnedWatch[] {
  return deps.state.watchesSince(now - KEEP_SAMPLING_MS).filter(({ watch }) => hasLevels(watch));
}

/** 有没有在盯的部署（外壳据此给 15m 采集让出盘中那一份预算）。 */
export function intrabarWatching(state: IntrabarStateRepository, now: number): boolean {
  return watchedSince({ state }, now).length > 0;
}

function recordFailure(deps: IntrabarDeps, now: number, stage: string, error: unknown): void {
  // 只记阶段与异常类名（事件不含用户信息，所有者 / 部署 id 不进）。
  deps.collectorState.recordEvent({
    at: now,
    kind: "intrabar_failed",
    coin: null,
    interval: null,
    detail: { stage, error: error instanceof Error ? error.name : "unknown" },
  });
}

function withinBudget(deps: IntrabarDeps, now: number, estimate: number): boolean {
  if (estimate > deps.shares.total) return false;
  const spent = deps.collectorState.spendsSince(now - WEIGHT_WINDOW_MS);
  return checkBudget(spent, now, estimate, deps.shares.total).ok;
}

/** 每个被盯的币要从哪一刻起的 1m（那几根里最早的开盘）。 */
function neededFrom(watches: readonly OwnedWatch[]): Map<string, number> {
  const needs = new Map<string, number>();
  for (const { watch } of watches) {
    needs.set(watch.coin, Math.min(needs.get(watch.coin) ?? watch.from, watch.from));
  }
  return needs;
}

/** production 已被连续归档覆盖的币，直接检查归档行，无需 allMids 采样。 */
function fallbackCoins(deps: IntrabarDeps, watched: readonly OwnedWatch[], now: number): string[] {
  const needed = neededFrom(watched);
  if (!deps.archiveMinutes) return [...needed.keys()];
  const through = settledMinute(now);
  return [...needed]
    .filter(([coin, from]) => {
      const coverage = deps.state.archiveMinuteCoverage(coin);
      return coverage === null || coverage.from > from || coverage.through < through;
    })
    .map(([coin]) => coin);
}

/** 按 1m 拉（HL 原生）：预算不够就这一轮到此为止，下一轮接着。 */
async function fetchMinutes(
  deps: IntrabarDeps,
  needs: ReadonlyMap<string, number>,
  now: number,
): Promise<void> {
  const currentMinute = deps.archiveMinutes ? settledMinute(now) : minuteOf(now);
  for (const [coin, needFrom] of needs) {
    const plan = candleFetchPlan(deps.state.minuteCoverage(coin), needFrom, currentMinute);
    if (plan === null) continue;
    const expected = (currentMinute - plan.fetchFrom) / MINUTE_MS + 1;
    const estimate = hlInfoWeight("candleSnapshot", expected);
    if (!withinBudget(deps, now, estimate)) return;
    try {
      const rows = await metered(
        deps.collectorState,
        "intrabar",
        "candleSnapshot",
        now,
        () =>
          deps.hl.minuteCandles(
            coin,
            plan.fetchFrom,
            deps.archiveMinutes ? currentMinute - 1 : now,
          ),
        estimate,
      );
      const closed = rows.filter((row) => row.time >= plan.fetchFrom && row.time < currentMinute);
      deps.state.saveMinutes(
        coin,
        closed,
        { from: plan.coverageFrom, through: currentMinute },
        deps.archiveMinutes,
      );
    } catch (error) {
      recordFailure(deps, now, "minutes", error);
      if (error instanceof HlRequestError && error.rateLimited) return;
    }
  }
}

/** allMids 采样一次，并进各币这一分钟的合成 1m（不写归档：不是 HL 的 K 线）。 */
async function sampleMids(
  deps: IntrabarDeps,
  coins: readonly string[],
  now: number,
): Promise<void> {
  const estimate = hlInfoWeight("allMids", 0);
  if (!withinBudget(deps, now, estimate)) return;
  let mids: Readonly<Record<string, string>> | undefined;
  try {
    [mids] = await metered(
      deps.collectorState,
      "intrabar",
      "allMids",
      now,
      async () => [await deps.hl.allMids()],
      estimate,
    );
  } catch (error) {
    recordFailure(deps, now, "mids", error);
    return;
  }
  const minute = minuteOf(now);
  for (const coin of coins) {
    const price = mids?.[coin];
    if (price === undefined) continue;
    const current = deps.state.minutes(coin, minute, minute + MINUTE_MS)[0] ?? null;
    const coverage = sampledCoverage(deps.state.minuteCoverage(coin), minute);
    deps.state.saveMinutes(coin, [mergeMidSample(current, minute, price)], coverage, false);
  }
}

/** allMids 模式里，那根开盘以来收录不完整的币（中途才开始采）：按 1m 补一次（有预算的话）。 */
function uncovered(deps: IntrabarDeps, needs: ReadonlyMap<string, number>): Map<string, number> {
  return new Map(
    [...needs].filter(([coin, from]) => {
      const coverage = deps.state.minuteCoverage(coin);
      return coverage === null || coverage.from > from;
    }),
  );
}

/** 碰到区间的监视按所有者分组唤醒；唤醒失败只记事件，下一轮还在区间里会再唤醒。 */
async function wakeTriggered(deps: IntrabarDeps, watches: readonly OwnedWatch[]): Promise<number> {
  const byOwner = new Map<string, OwnedWatch[]>();
  const closedThrough = new Map<string, number>();
  for (const owned of watches) {
    const { watch } = owned;
    const coverage = deps.state.minuteCoverage(watch.coin);
    if (coverage === null || coverage.from > watch.from) continue;
    const closed = deps.state.minutes(watch.coin, watch.from, Math.min(watch.to, coverage.through));
    if (!watchTriggered(watch, closed)) continue;
    closedThrough.set(watch.coin, coverage.through);
    byOwner.set(owned.owner, [...(byOwner.get(owned.owner) ?? []), owned]);
  }
  const now = deps.now();
  await Promise.all(
    [...byOwner].map(async ([owner, owned]) => {
      const minutes: Record<string, ArchiveCandle[]> = {};
      for (const [coin, from] of neededFrom(owned)) {
        minutes[coin] = deps.state.minutes(coin, from, closedThrough.get(coin) ?? from);
      }
      const watchesToCheck = owned.map(({ watch }) => ({
        deploymentId: watch.deploymentId,
        from: watch.from,
      }));
      try {
        const result = await deps.owners.check(owner, { watches: watchesToCheck, minutes });
        for (const { deploymentId, from, band } of result.resolved) {
          deps.state.resolveWatch(owner, deploymentId, from, band);
        }
      } catch (error) {
        recordFailure(deps, now, "wake", error);
      }
    }),
  );
  return byOwner.size;
}

/** 一轮盘中检查（采集 DO 的 alarm 调）。 */
export async function runIntrabarCheck(deps: IntrabarDeps): Promise<IntrabarTickResult> {
  const now = deps.now();
  const watched = watchedSince(deps, now);
  // 还能比的：那根还没收盘，或刚收盘、最后一分钟还没比过。
  const checkable = watched.filter(({ watch }) => watch.to + LAST_MINUTE_GRACE_MS > now);
  const fallback = fallbackCoins(deps, watched, now);
  // staging 给 1m / 5m 部署拉近期 1m（SIG-206）花掉的不算盘中能用的：放不下就改 allMids，每个在盯的币照样比得上
  const fed = deps.collectorState
    .spendsSince(now - WEIGHT_WINDOW_MS)
    .reduce((sum, spend) => (spend.source === "minuteFeed" ? sum + spend.weight : sum), 0);
  const mode = intrabarMode(fallback.length, deps.shares.intrabar - fed);
  const needs = neededFrom(checkable);
  if (mode === "candles") {
    await fetchMinutes(deps, needs, now);
  } else {
    await sampleMids(deps, fallback, now);
    await fetchMinutes(deps, uncovered(deps, needs), now);
  }
  // allMids 每 6 秒一轮；production 等归档收盘后再比对。
  const compareFrom = deps.archiveMinutes ? settledMinute(now) + CLOSE_SETTLE_MS : minuteOf(now);
  const compare = mode === "candles" || now - compareFrom < MIDS_SAMPLE_MS;
  const woken = compare ? await wakeTriggered(deps, checkable) : 0;
  // 已封存的行再留一天两小时，刚收盘的 1d 监视也能从开盘读起。
  const keepFrom = deps.archiveMinutes
    ? minuteOf(now) - TIMEFRAME_MS["1d"] - 2 * TIMEFRAME_MS["1h"]
    : bucketStart(now, "1h");
  deps.state.pruneMinutes(Math.min(keepFrom, ...watched.map(({ watch }) => watch.from)));
  // 唤醒之后可能都平掉了（所有者已另报）：还有在盯的才排下一轮。
  const remaining = watchedSince(deps, now);
  if (mode === "mids")
    return { woken, nextWakeAt: remaining.length === 0 ? null : now + MIDS_SAMPLE_MS };
  const stillCheckable = remaining.some(({ watch }) => watch.to + LAST_MINUTE_GRACE_MS > now);
  const nextCheckAt = deps.archiveMinutes ? nextMinuteCaptureAt : nextMinuteCheckAt;
  return { woken, nextWakeAt: stillCheckable ? nextCheckAt(now) : null };
}
