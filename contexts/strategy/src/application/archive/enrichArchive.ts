import { aggregateTradeCounts, BASE_INTERVAL, bucketStart } from "../../domain/archive/aggregation";
import {
  enrichmentJobKey,
  JOB_PRIORITY,
  type ArchiveEnrichmentJob,
} from "../../domain/archive/collectionJobs";
import type { CandleMismatch } from "../../domain/archive/reconciliation";
import {
  CANDLE_SNAPSHOT_LIMIT,
  hlInfoWeight,
  TIME_RANGE_PAGE_LIMIT,
} from "../../domain/archive/throttle";
import { TIMEFRAME_MS, type ArchivedTimeframe } from "../../domain/value-objects/timeframe";
import type { CollectorDeps } from "./collector";
import { metered } from "./metered";
import type { CollectorStateRepository } from "./ports";

// 文档给 5000 根，mainnet BTC 实测 15m 返回 5010 根；给一个权重档的余量并限制请求区间。
// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#candle-snapshot
const HISTORY_CANDLE_LIMIT = CANDLE_SNAPSHOT_LIMIT + 60;
/** 每次最多涉及五个月分块，避免历史长周期一次占用 alarm 太久。 */
const CANDLE_PAGE_MS = 120 * TIMEFRAME_MS["1d"];

/** 只给上线前已有的归档序列排一次队；新币的首次采集本身就带新字段。 */
export function scheduleArchiveEnrichment(state: CollectorStateRepository): void {
  state.enqueue(
    state.allSeries().map(({ coin, id, cursor }) => {
      const interval = id.kind === "candles" ? id.interval : null;
      return {
        job: { kind: "enrich", coin, interval, from: cursor.first, through: cursor.last },
        priority: interval === BASE_INTERVAL ? JOB_PRIORITY.enrichBase : JOB_PRIORITY.enrich,
        dueAt: 0,
      };
    }),
  );
}

function candlePage(job: ArchiveEnrichmentJob, interval: ArchivedTimeframe) {
  const step = TIMEFRAME_MS[interval];
  // 用序列末端界定请求范围；下架币的最近 5000 根可能远早于现在。
  const earliest = job.through - (HISTORY_CANDLE_LIMIT - 1) * step;
  const from = Math.max(job.from, earliest);
  return { from, through: Math.min(job.through, from + CANDLE_PAGE_MS - step) };
}

export function enrichmentWeight(job: ArchiveEnrichmentJob): number {
  const { interval } = job;
  if (interval === null) return hlInfoWeight("fundingHistory", TIME_RANGE_PAGE_LIMIT);
  const { from, through } = candlePage(job, interval);
  const count = (through - from) / TIMEFRAME_MS[interval] + 1;
  return hlInfoWeight("candleSnapshot", count);
}

export async function runArchiveEnrichment(
  deps: CollectorDeps,
  job: ArchiveEnrichmentJob,
  now: number,
): Promise<{ readonly job: ArchiveEnrichmentJob; readonly dueAt: number } | null> {
  const { coin, interval } = job;
  if (interval === null) {
    const next = await enrichFunding(deps, job, now);
    return next === null ? null : { job: { ...job, from: next }, dueAt: now };
  }
  if (interval !== BASE_INTERVAL) {
    const base = deps.state.pendingJob(enrichmentJobKey(coin, BASE_INTERVAL));
    if (base !== null) return { job, dueAt: base.dueAt };
  }
  const { from, through } = candlePage(job, interval);
  await enrichCandles(deps, coin, interval, { from, through }, now);
  return through < job.through
    ? { job: { ...job, from: through + TIMEFRAME_MS[interval] }, dueAt: now }
    : null;
}

async function enrichFunding(
  deps: CollectorDeps,
  { coin, from, through }: ArchiveEnrichmentJob,
  now: number,
): Promise<number | null> {
  const fetched = await metered(deps.state, "collection", "fundingHistory", now, () =>
    deps.hl.funding(coin, from, through),
  );
  let last = from - 1;
  const premiums = new Map<number, string>();
  for (const { time, premium } of fetched) {
    if (time < from || time > through) continue;
    last = Math.max(last, time);
    if (premium !== undefined) premiums.set(time, premium);
  }
  if (last < from) return null;
  const archived = await deps.archive.funding(coin, from, last + 1);
  const rows = archived.rows.flatMap((row) => {
    const premium = premiums.get(row.time);
    return row.premium === undefined && premium !== undefined ? [{ ...row, premium }] : [];
  });
  if (rows.length > 0) await deps.writer.correctFunding(coin, rows);
  return last < through ? last + 1 : null;
}

async function aggregatedCounts(
  deps: CollectorDeps,
  coin: string,
  interval: ArchivedTimeframe,
  from: number,
  to: number,
): Promise<Map<number, number>> {
  if (interval === BASE_INTERVAL) return new Map();
  const base = deps.state.series(coin, { kind: "candles", interval: BASE_INTERVAL });
  if (base === null || base.first >= to) return new Map();
  const slice = await deps.archive.candles(coin, BASE_INTERVAL, Math.max(from, base.first), to);
  return aggregateTradeCounts(slice.rows, interval);
}

async function enrichCandles(
  deps: CollectorDeps,
  coin: string,
  interval: ArchivedTimeframe,
  { from, through }: { readonly from: number; readonly through: number },
  now: number,
): Promise<void> {
  const fetched = await metered(deps.state, "collection", "candleSnapshot", now, () =>
    deps.hl.candles(coin, interval, from, through),
  );
  const native = new Map(fetched.map(({ time, n }) => [time, n]));
  const to = through + TIMEFRAME_MS[interval];
  const [archived, aggregated] = await Promise.all([
    deps.archive.candles(coin, interval, from, to),
    aggregatedCounts(deps, coin, interval, from, to),
  ]);
  const mismatches: CandleMismatch[] = [];
  const rows = archived.rows.flatMap((row) => {
    if (row.n !== undefined) return [];
    const sum = aggregated.get(row.time);
    const nativeCount = native.get(row.time);
    const n = sum ?? nativeCount;
    if (sum !== undefined && nativeCount !== undefined && sum !== nativeCount) {
      mismatches.push({ kind: "field_mismatch", time: row.time, fields: ["n"] });
    }
    return n === undefined ? [] : [{ ...row, n }];
  });
  if (rows.length > 0) await deps.writer.correctCandles(coin, interval, rows);
  if (mismatches.length > 0) {
    deps.state.recordEvent({
      at: now,
      kind: "reconcile_mismatch",
      coin,
      interval,
      detail: { from, to, count: mismatches.length, mismatches: mismatches.slice(0, 20) },
    });
  }
}
