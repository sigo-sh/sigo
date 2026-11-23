import { TIMEFRAME_MS, type ArchivedTimeframe } from "../value-objects/timeframe";
import {
  AGGREGATED_INTERVALS,
  BASE_INTERVAL,
  bucketStart,
  type AggregatedInterval,
} from "./aggregation";

// 采集任务与排期（spec §6「持续采集」）：Cron 每 15 分钟唤醒一次，只负责按下表排任务；任务由采集 DO 按 HL 权重预算
// 分摊着跑（`throttle.ts`）。每个任务只打一次 HL，按「序列游标」决定从哪抓，所以漏跑的轮次下次自动补上。
//
// | 何时 | 任务 | 优先级 |
// | -- | -- | -- |
// | 每轮（15m 收盘） | 每个币的 15m K 线；有活跃部署的币先抓 | 1 / 2 |
// | 整点 | 刷新主 DEX perp 列表（新币自动纳入）+ 每个币的资金费；有活跃部署的币的资金费先抓 | 0 / 1 / 3 |
// | 新币（或首次上线） | 一次性回补：15m / 1h / 4h / 1d 原生 K 线 + 资金费全量 | 4 |
// | 整点 | 最近 2 个 UTC 日里还没对过账的那天：1h / 4h / 1d 与 HL 原生对账（日终后错开 30 分钟）；漏跑的下个整点补上 | 5 |

export type CollectionJob =
  | { readonly kind: "universe" }
  /** 从该序列的游标起抓 HL 原生 K 线：15m 每轮都抓；1h / 4h / 1d 只在回补与「15m 缺口补不回来」时抓。 */
  | { readonly kind: "candles"; readonly coin: string; readonly interval: ArchivedTimeframe }
  | { readonly kind: "funding"; readonly coin: string }
  | ArchiveEnrichmentJob
  | {
      readonly kind: "reconcile";
      readonly coin: string;
      readonly interval: AggregatedInterval;
      /** 对账的 UTC 日（当天 00:00 的毫秒时刻）。 */
      readonly day: number;
    };

/** 一次性补字段；`from` 是下一次请求的起点，`through` 固定在排队时的最后一行。 */
export interface ArchiveEnrichmentJob {
  readonly kind: "enrich";
  readonly coin: string;
  readonly interval: ArchivedTimeframe | null;
  readonly from: number;
  readonly through: number;
}

export const JOB_PRIORITY = {
  universe: 0,
  deployedCandles: 1,
  candles: 2,
  funding: 3,
  backfill: 4,
  reconcile: 5,
  enrichBase: 6,
  enrich: 7,
} as const;

/** 收盘后等几秒再抓，给 HL 留出把最后一笔成交记进 K 线的时间。 */
export const CLOSE_SETTLE_MS = 5_000;

/**
 * 有活跃部署的币整点资金费还没出（HL 偶尔晚几分钟才有）：本小时内每分钟再抓一次，拿到为止，最多到整点后这么久（SIG-206）。
 * 模拟部署整点那根要等它（最多 30 分钟），1m 部署每小时都碰上；没部署的币照旧等下一个整点。
 */
export const FUNDING_RETRY_MS = 60_000;
export const FUNDING_RETRY_WINDOW_MS = 30 * 60_000;

/** 资金费任务跑完后要不要本小时内再抓：`latest` = 归档里最后一条结算的时刻（没有 = null）；不再抓 → null。 */
export function fundingRetryAt(input: {
  readonly deployed: boolean;
  readonly latest: number | null;
  readonly now: number;
}): number | null {
  if (!input.deployed) return null;
  const hour = bucketStart(input.now, "1h");
  if (input.latest !== null && input.latest >= hour) return null;
  const retryAt = input.now + FUNDING_RETRY_MS;
  return retryAt <= hour + FUNDING_RETRY_WINDOW_MS ? retryAt : null;
}

/** 每日对账在 00:00 收盘那轮之后再跑。 */
export const RECONCILE_DELAY_MS = 30 * 60_000;

/** 对账回看几天：这几天里还没对过账的日子在每个整点重新排上（Cron 漏跑 / 采集落后时补跑）。 */
export const RECONCILE_LOOKBACK_DAYS = 2;

export interface ScheduledJob {
  readonly job: CollectionJob;
  readonly priority: number;
  readonly dueAt: number;
}

/** 任务去重键：同一序列同时只排一个任务（重复排入取更高优先级、更早的到期时刻）。 */
export function jobKey(job: CollectionJob): string {
  switch (job.kind) {
    case "universe":
      return "universe";
    case "candles":
      return `candles:${job.coin}:${job.interval}`;
    case "funding":
      return `funding:${job.coin}`;
    case "enrich":
      return enrichmentJobKey(job.coin, job.interval);
    case "reconcile":
      return `reconcile:${job.coin}:${job.interval}:${job.day}`;
  }
}

export function enrichmentJobKey(coin: string, interval: ArchivedTimeframe | null): string {
  return `enrich:${coin}:${interval ?? "funding"}`;
}

/** 新币（或首次上线）的一次性回补：各周期原生 K 线 + 资金费全量。 */
export function backfillJobs(coin: string, now: number): ScheduledJob[] {
  const intervals: ArchivedTimeframe[] = [BASE_INTERVAL, ...AGGREGATED_INTERVALS];
  return [
    ...intervals.map((interval) => ({
      job: { kind: "candles", coin, interval } as const,
      priority: JOB_PRIORITY.backfill,
      dueAt: now,
    })),
    { job: { kind: "funding", coin }, priority: JOB_PRIORITY.backfill, dueAt: now },
  ];
}

/**
 * 一次 Cron 唤醒要排的任务。`scheduledTime` 是 Cron 的计划时刻（会晚到几秒，按 15m 对齐）；`coins` 是当前在采的币；
 * `deployedCoins` 是有活跃部署的币（先抓）。还没有币表（首次上线）时先刷新列表。
 */
export function jobsForTick(input: {
  readonly scheduledTime: number;
  readonly coins: readonly string[];
  readonly deployedCoins: ReadonlySet<string>;
  /** 某币某周期某天是否已经对过账（对过的不再排）。 */
  readonly isReconciled: (coin: string, interval: AggregatedInterval, day: number) => boolean;
}): ScheduledJob[] {
  const tick = bucketStart(input.scheduledTime, BASE_INTERVAL);
  const settled = tick + CLOSE_SETTLE_MS;
  const jobs: ScheduledJob[] = [];
  const hourly = tick % TIMEFRAME_MS["1h"] === 0;
  if (hourly || input.coins.length === 0) {
    jobs.push({ job: { kind: "universe" }, priority: JOB_PRIORITY.universe, dueAt: tick });
  }
  for (const coin of input.coins) {
    jobs.push({
      job: { kind: "candles", coin, interval: BASE_INTERVAL },
      priority: input.deployedCoins.has(coin) ? JOB_PRIORITY.deployedCandles : JOB_PRIORITY.candles,
      dueAt: settled,
    });
  }
  if (hourly) {
    for (const coin of input.coins) {
      // 模拟部署整点那根要等资金费进归档（1m 部署每小时都会碰上，SIG-206）：有部署的币和它的 15m 一起先抓
      const priority = input.deployedCoins.has(coin)
        ? JOB_PRIORITY.deployedCandles
        : JOB_PRIORITY.funding;
      jobs.push({ job: { kind: "funding", coin }, priority, dueAt: settled });
    }
  }
  if (hourly) {
    const today = bucketStart(tick, "1d");
    for (let back = 1; back <= RECONCILE_LOOKBACK_DAYS; back += 1) {
      const day = today - back * TIMEFRAME_MS["1d"];
      const dueAt = Math.max(tick, day + TIMEFRAME_MS["1d"] + RECONCILE_DELAY_MS);
      for (const coin of input.coins) {
        for (const interval of AGGREGATED_INTERVALS) {
          if (input.isReconciled(coin, interval, day)) continue;
          jobs.push({
            job: { kind: "reconcile", coin, interval, day },
            priority: JOB_PRIORITY.reconcile,
            dueAt,
          });
        }
      }
    }
  }
  return jobs;
}
