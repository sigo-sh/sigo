import { MINUTE_MS } from "../../domain/archive/intrabarWatch";
import {
  checkShare,
  hlInfoWeight,
  WEIGHT_WINDOW_MS,
  type WeightShares,
} from "../../domain/archive/throttle";
import type { ArchiveCandle } from "../../domain/value-objects/marketData";
import { settledMinute, type MinuteArchiveBuffer } from "./minuteCollector";
import { HlRequestError, type CollectorStateRepository, type HlMarketDataPort } from "./ports";

// 采集 DO 给 1m / 5m 部署的近期 1m（SIG-206，`RecentMinutesPort` 的采集侧，spec §14.7）：归档按 UTC 小时封存，部署收盘后
// 几秒就要刚收盘的那根。
// - production：只读 SIG-193 的 SQLite 缓冲里进连续归档的原生 1m（之后封存进 R2 的就是这一份），不打 HL。
// - staging：采集 DO 没有行情流、缓冲里没有连续 1m，按需拉 HL 原生 1m。计入盘中同一本权重账（来源 `minuteFeed`），自己最多用
//   {@link MINUTE_FEED_WEIGHT_PER_MINUTE}，给盘中检查留出余量；同一个币一分钟只拉一次（各所有者共用 DO 内存里的缓存）。预算
//   不够就这次不拉、返回缓存里有的（部署 30 秒后再看），每币每分钟记一条 `minute_feed_throttled`。

/** staging 拉近期 1m 每分钟最多用的权重：一次 `candleSnapshot` 20 起，约 3 个币；盘中检查（合计 100）至少还剩 40。 */
export const MINUTE_FEED_WEIGHT_PER_MINUTE = 40;

/** 最多给多久以前的近期 1m：production 缓冲封存后还留约 26 小时；staging 拉的窗口另限 {@link FETCH_WINDOW_MS}。 */
const RECENT_WINDOW_MS = 26 * 60 * MINUTE_MS;

/** staging 一次往回拉多久（3 小时 = 180 根，权重 23）：归档末端通常只落后一小时出头。 */
const FETCH_WINDOW_MS = 3 * 60 * MINUTE_MS;

/** staging 某个币拉到的 1m：`from` 起拉过（`rows` 升序，可能有缺口），`throttledAt` = 上次因预算没拉的那一分钟。 */
export interface MinuteFeedEntry {
  readonly from: number;
  readonly rows: readonly ArchiveCandle[];
  readonly throttledAt?: number;
}

export interface RecentMinutesDeps {
  /** production（采集角色）读缓冲；staging 按需拉 HL。同 `IntrabarDeps.archiveMinutes`。 */
  readonly archiveMinutes: boolean;
  readonly buffer: Pick<MinuteArchiveBuffer, "recentRows">;
  readonly hl: Pick<HlMarketDataPort, "minuteCandles">;
  readonly collectorState: Pick<
    CollectorStateRepository,
    "spendsSince" | "recordSpend" | "recordEvent"
  >;
  readonly shares: WeightShares;
  /** staging 的拉取缓存（采集 DO 实例内存，重启即空）。 */
  readonly cache: Map<string, MinuteFeedEntry>;
  /** staging 正在拉的币（同上，内存）：同一个币并发进来的请求等这一次，不重复打 HL。 */
  readonly inflight: Map<string, Promise<unknown>>;
  readonly now: () => number;
}

function since(rows: readonly ArchiveCandle[], from: number): ArchiveCandle[] {
  return rows.filter((row) => row.time >= from);
}

/** 缓存够用就接着它往后拉（从最后一行之后），否则从 `start` 重拉；返回 null = 缓存不能接着用。 */
function continuationOf(cached: MinuteFeedEntry | undefined, start: number): number | null {
  if (cached === undefined || cached.from > start) return null;
  const last = cached.rows.at(-1);
  return last === undefined ? cached.from : last.time + MINUTE_MS;
}

/** 预算不够这次不拉：每币每分钟记一条事件（缓存里记下记过的那一分钟）。 */
function recordThrottled(
  deps: RecentMinutesDeps,
  coin: string,
  through: number,
  detail: { readonly weight: number; readonly retryAt: number },
): void {
  const cached = deps.cache.get(coin);
  if (cached?.throttledAt === through) return;
  deps.collectorState.recordEvent({
    at: deps.now(),
    kind: "minute_feed_throttled",
    coin,
    interval: "1m",
    detail,
  });
  deps.cache.set(
    coin,
    cached === undefined
      ? { from: Number.POSITIVE_INFINITY, rows: [], throttledAt: through }
      : { ...cached, throttledAt: through },
  );
}

/** 拉 `[fetchFrom, through)` 的 HL 原生 1m（只收已收盘的）；失败记 `collect_failed`，返回 null。 */
async function fetchClosed(
  deps: RecentMinutesDeps,
  coin: string,
  fetchFrom: number,
  through: number,
): Promise<ArchiveCandle[] | null> {
  try {
    const fetched = await deps.hl.minuteCandles(coin, fetchFrom, through - 1);
    // HL 对还没被后续成交确认的无成交尾巴不出行，下次从最后一行之后接着拉。
    return fetched.filter((row) => row.time >= fetchFrom && row.time < through);
  } catch (error) {
    deps.collectorState.recordEvent({
      at: deps.now(),
      kind: "collect_failed",
      coin,
      interval: "1m",
      detail: {
        stage: "minute_feed",
        error: error instanceof Error ? error.name : "unknown",
        status: error instanceof HlRequestError ? error.status : null,
      },
    });
    return null;
  }
}

async function fetchMinutes(
  deps: RecentMinutesDeps,
  coin: string,
  from: number,
): Promise<ArchiveCandle[]> {
  const now = deps.now();
  const through = settledMinute(now);
  const windowStart = through - FETCH_WINDOW_MS;
  const start = Math.max(from, windowStart);
  const cached = deps.cache.get(coin);
  const continued = continuationOf(cached, start);
  const fetchFrom = continued ?? start;
  const fallback = () => since(cached?.rows ?? [], from);
  if (fetchFrom >= through) return fallback();

  const weight = hlInfoWeight("candleSnapshot", (through - fetchFrom) / MINUTE_MS);
  const budget = checkShare(deps.collectorState.spendsSince(now - WEIGHT_WINDOW_MS), now, weight, {
    source: "minuteFeed",
    share: MINUTE_FEED_WEIGHT_PER_MINUTE,
    total: deps.shares.total,
  });
  if (!budget.ok) {
    recordThrottled(deps, coin, through, { weight, retryAt: budget.retryAt });
    return fallback();
  }
  deps.collectorState.recordSpend({ at: now, source: "minuteFeed", weight });
  const closed = await fetchClosed(deps, coin, fetchFrom, through);
  if (closed === null) return fallback();
  const reused = continued !== null && cached !== undefined;
  const rows = (reused ? [...cached.rows, ...closed] : closed).filter(
    (row) => row.time >= windowStart,
  );
  deps.cache.set(coin, { from: reused ? Math.max(cached.from, windowStart) : fetchFrom, rows });
  return since(rows, from);
}

/** `from`（含）起已收盘的原生 1m（升序）。production 只读缓冲；staging 按需拉、受预算限制，拉不到就给缓存里有的。 */
export async function serveRecentMinutes(
  deps: RecentMinutesDeps,
  coin: string,
  from: number,
): Promise<ArchiveCandle[]> {
  const now = deps.now();
  const start = Math.max(from, settledMinute(now) - RECENT_WINDOW_MS);
  if (deps.archiveMinutes) return deps.buffer.recentRows(coin, start, settledMinute(now));
  // 各所有者同一分钟收盘后几乎同时来问同一个币：正在拉的就等它，拉完从缓存给（拉失败也不再各自重拉）
  const inflight = deps.inflight.get(coin);
  if (inflight !== undefined) {
    await inflight;
    return since(deps.cache.get(coin)?.rows ?? [], start);
  }
  const fetching = fetchMinutes(deps, coin, start);
  deps.inflight.set(coin, fetching);
  try {
    return await fetching;
  } finally {
    deps.inflight.delete(coin);
  }
}
