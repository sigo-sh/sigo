import { bucketStart } from "../../domain/archive/aggregation";
import { CLOSE_SETTLE_MS, JOB_PRIORITY } from "../../domain/archive/collectionJobs";
import { acceptCandles } from "../../domain/archive/continuity";
import type { MinuteSeriesCoverage, SeriesCursor } from "../../domain/archive/coverage";
import { MINUTE_MS, minuteOf } from "../../domain/archive/intrabarWatch";
import { closedBarsFromStream, streamServes } from "../../domain/archive/streamCandles";
import {
  CANDLE_SNAPSHOT_LIMIT,
  hlInfoWeight,
  remainingBackgroundWeight,
  WEIGHT_WINDOW_MS,
  type WeightShares,
} from "../../domain/archive/throttle";
import type { ArchiveCandle } from "../../domain/value-objects/marketData";
import { TIMEFRAME_MS } from "../../domain/value-objects/timeframe";
import {
  HlRequestError,
  type CandleStreamPort,
  type CollectorStateRepository,
  type HlMarketDataPort,
} from "./ports";

const REST_WEIGHT_PER_MINUTE = 120;
const REST_RETRY_EMPTY_MS = 5 * MINUTE_MS;
const PUT_CONCURRENCY = 4;
const PUTS_PER_ALARM = 12;

export interface MinuteArchiveProgress {
  readonly cursor: SeriesCursor | null;
  readonly close: string | null;
  readonly nextRestAt: number;
}

/** 某币 1m 的收录进度与最早一根还没写进归档的分钟（没有 = null）。 */
export interface MinuteArchiveState {
  readonly coin: string;
  readonly cursor: SeriesCursor;
  readonly unpublishedFrom: number | null;
}

interface MinuteArchiveHour {
  readonly coin: string;
  readonly hour: number;
  readonly rows: readonly ArchiveCandle[];
}

export interface MinuteArchiveBuffer {
  progress(coin: string): MinuteArchiveProgress;
  save(coin: string, cursor: SeriesCursor, rows: readonly ArchiveCandle[]): void;
  saveStream(updates: readonly MinuteArchiveUpdate[]): void;
  deferRest(coin: string, nextRestAt: number): void;
  pending(before: number, limit: number): MinuteArchiveHour[];
  markPublished(coin: string, hour: number): void;
  /** 各币的收录进度（有游标的币，按币名）。 */
  states(): MinuteArchiveState[];
  /** 进连续归档的原生 1m 里 `[from, to)` 的（升序；SIG-206 给 1m / 5m 部署接尾巴，只读缓冲）。 */
  recentRows(coin: string, from: number, to: number): ArchiveCandle[];
}

export interface MinuteArchiveUpdate {
  readonly coin: string;
  readonly cursor: SeriesCursor;
  readonly rows: readonly ArchiveCandle[];
}

interface MinuteStreamDeps {
  readonly buffer: MinuteArchiveBuffer;
  readonly state: Pick<CollectorStateRepository, "activeCoins" | "recordEvent">;
  readonly stream: CandleStreamPort;
}

interface MinuteCollectorDeps extends Omit<MinuteStreamDeps, "state"> {
  readonly hl: Pick<HlMarketDataPort, "minuteCandles">;
  readonly state: Pick<
    CollectorStateRepository,
    "activeCoins" | "earliestDue" | "spendsSince" | "recordSpend" | "recordEvent"
  >;
  readonly shares: WeightShares;
  readonly now: () => number;
  readonly publish: (chunk: MinuteArchiveHour) => Promise<void>;
}

/**
 * 各币已写进归档的 1m 范围（SIG-206，进覆盖范围索引）：从收录的第一分钟起，到「游标越过的最后一个整小时」与「最早还没写进
 * R2 的那一小时」里早的那个为止。回补期间新的小时先写，旧的后写，早于末端的小块在写完之前读出来是空的。
 */
export function minuteArchiveCoverage(
  states: readonly MinuteArchiveState[],
): MinuteSeriesCoverage[] {
  return states.flatMap(({ coin, cursor, unpublishedFrom }) => {
    const sealed = bucketStart(cursor.last + MINUTE_MS, "1h");
    const to =
      unpublishedFrom === null ? sealed : Math.min(sealed, bucketStart(unpublishedFrom, "1h"));
    return to > cursor.first ? [{ coin, range: { from: cursor.first, to } }] : [];
  });
}

/** 1m 和 15m 一样等收盘 5 秒；这之前盘中检查也仍只看到上一轮。 */
export function settledMinute(now: number): number {
  return minuteOf(now - CLOSE_SETTLE_MS);
}

export function nextMinuteCaptureAt(now: number): number {
  return settledMinute(now) + MINUTE_MS + CLOSE_SETTLE_MS;
}

function recordGaps(
  deps: MinuteStreamDeps,
  coin: string,
  gaps: ReturnType<typeof acceptCandles>["gaps"],
  now: number,
): void {
  for (const { from, to } of gaps) {
    deps.state.recordEvent({
      at: now,
      kind: "gap_unrecoverable",
      coin,
      interval: "1m",
      detail: { from, to },
    });
  }
}

/** 先把收盘后的流写入共享缓冲，盘中检查能立即读到；这一步不发网络请求。 */
export function captureMinuteStream(deps: MinuteStreamDeps, now: number): void {
  const updates = deps.state.activeCoins().flatMap((coin) => {
    const { cursor, close } = deps.buffer.progress(coin);
    const rows = closedBarsFromStream({
      cursor,
      interval: "1m",
      stream: deps.stream.bars(coin),
      lastClose: close,
      now,
    });
    if (rows === null) return [];
    const accepted = acceptCandles({
      cursor,
      interval: "1m",
      fetched: rows,
      now: settledMinute(now),
    });
    return accepted.rows.length === 0 || accepted.cursor === null
      ? []
      : [{ coin, ...accepted, cursor: accepted.cursor }];
  });
  deps.buffer.saveStream(updates);
  for (const { coin, gaps } of updates) recordGaps(deps, coin, gaps, now);
}

function remainingRestWeight(deps: MinuteCollectorDeps, now: number): number {
  const spent = deps.state.spendsSince(now - WEIGHT_WINDOW_MS);
  const due = deps.state.earliestDue(JOB_PRIORITY.enrichBase);
  const close = bucketStart(now, "15m") + CLOSE_SETTLE_MS;
  const nextClose = close > now ? close : close + TIMEFRAME_MS["15m"];
  return Math.min(
    REST_WEIGHT_PER_MINUTE -
      spent.reduce((used, row) => (row.source === "minuteArchive" ? used + row.weight : used), 0),
    remainingBackgroundWeight(
      spent,
      deps.shares,
      Math.min(due ?? Infinity, nextClose) <= now + WEIGHT_WINDOW_MS,
    ),
  );
}

function recordFailure(
  deps: MinuteCollectorDeps,
  coin: string,
  stage: string,
  error: unknown,
): void {
  deps.state.recordEvent({
    at: deps.now(),
    kind: "collect_failed",
    coin,
    interval: "1m",
    detail: {
      stage,
      error: error instanceof Error ? error.name : "unknown",
      status: error instanceof HlRequestError ? error.status : null,
    },
  });
}

async function rest(deps: MinuteCollectorDeps): Promise<boolean> {
  const startedAt = deps.now();
  if (minuteOf(startedAt) !== settledMinute(startedAt)) return true;
  let available = remainingRestWeight(deps, startedAt);
  if (available < hlInfoWeight("candleSnapshot", 0)) return true;
  const coins = deps.state.activeCoins().map((coin) => ({ coin, ...deps.buffer.progress(coin) }));
  coins.sort((a, b) => a.nextRestAt - b.nextRestAt);
  for (const { coin, cursor, nextRestAt } of coins) {
    const now = deps.now();
    if (nextRestAt > now) break;
    if (streamServes({ cursor, interval: "1m", stream: deps.stream.bars(coin), now })) continue;
    const through = settledMinute(now);
    const from = cursor === null ? 0 : cursor.last + MINUTE_MS;
    if (from >= through) continue;
    const count = Math.min(CANDLE_SNAPSHOT_LIMIT, (through - from) / MINUTE_MS);
    const weight = hlInfoWeight("candleSnapshot", count);
    if (weight > available) continue;
    // 先按请求时间窗的上界记账，同时给等待 REST 时进来的账户预检留足预算。
    deps.state.recordSpend({ at: now, source: "minuteArchive", weight });
    deps.buffer.deferRest(coin, now + REST_RETRY_EMPTY_MS);
    try {
      const rows = await deps.hl.minuteCandles(coin, from, through - 1);
      // 等 REST 时盘中检查可能已收下更新的 WS 数据，按最新游标过滤。
      const accepted = acceptCandles({
        cursor: deps.buffer.progress(coin).cursor,
        interval: "1m",
        fetched: rows,
        now: through,
      });
      if (accepted.rows.length > 0 && accepted.cursor !== null) {
        deps.buffer.save(coin, accepted.cursor, accepted.rows);
        recordGaps(deps, coin, accepted.gaps, now);
      }
      if (rows.length > 0) deps.buffer.deferRest(coin, now + MINUTE_MS);
    } catch (error) {
      recordFailure(deps, coin, "snapshot", error);
      if (error instanceof HlRequestError && error.rateLimited) return false;
    }
    available = remainingRestWeight(deps, deps.now());
    if (available < hlInfoWeight("candleSnapshot", 0)) break;
  }
  return true;
}

async function publishHours(deps: MinuteCollectorDeps, now: number): Promise<boolean> {
  const pending = deps.buffer.pending(bucketStart(settledMinute(now), "1h"), PUTS_PER_ALARM);
  let failed = false;
  for (let offset = 0; offset < pending.length; offset += PUT_CONCURRENCY) {
    await Promise.all(
      pending.slice(offset, offset + PUT_CONCURRENCY).map(async (chunk) => {
        try {
          await deps.publish(chunk);
          deps.buffer.markPublished(chunk.coin, chunk.hour);
        } catch (error) {
          failed = true;
          recordFailure(deps, chunk.coin, "publish", error);
        }
      }),
    );
  }
  return !failed && pending.length === PUTS_PER_ALARM;
}

/** REST 放在盘中检查与 15m 之后；封好的小时分批写 R2，按固定键幂等重试。 */
export async function runMinuteCollection(deps: MinuteCollectorDeps): Promise<number> {
  const restReady = await rest(deps);
  const now = deps.now();
  const more = await publishHours(deps, now);
  return restReady && more
    ? Math.min(nextMinuteCaptureAt(now), now + 1_000)
    : nextMinuteCaptureAt(now);
}
