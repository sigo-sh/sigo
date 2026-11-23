import type { ModelAccessMode } from "@sigla/agent-tooling";
import { safeBN } from "@sigla/shared-kernel/server";

// 用量页（SIGLA-1646 / SIGLA-1665）：按 UTC 日 × bot 从 `runs` 与压缩记录（`bot_compactions`，ADR-0242 §8：压缩不算 Run）现聚合，
// 不建汇总表（SIGLA-1648 §1.7）。花费是十进制字符串，求和全程 BigNumber（铁律 3）；token 是整数计数。估不出价的（白名单外 /
// 无公开价且 provider 没回 cost）不当 0 混进合计，单独计 `unpricedRuns` / `unpricedCompactions`，页面据此标「部分无法估价」。
// 托管的 Run 与压缩只计次数和 token，花费不进 `costEstimateUsd`（ADR-0239 §3：托管对外不下发美元数，额度只给比例），
// 所以 `costEstimateUsd` = 所有者自己的 key 上的约花费。

/** 用量页最长回看窗口：与 `runs` 保留期一致（90 天，SIGLA-1648 §1.12），再往前已被清理。 */
export const USAGE_MAX_WINDOW_DAYS = 90;
/** 不带 `from` / `to` 时的缺省窗口：含今天的近 7 个 UTC 日。 */
export const USAGE_DEFAULT_WINDOW_DAYS = 7;

const DAY_MS = 86_400_000;
const UTC_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** 聚合的原料：一个 Run 的用量字段（`runs` 行的子集）。 */
export interface UsageRunSample {
  readonly botId: string;
  /** ISO 时刻；按它的 UTC 日归桶。 */
  readonly startedAt: string;
  readonly modelAccess: ModelAccessMode;
  /** 服务商（`provider` 列）：订阅套餐的 Run 不按 token 估价，额度单独汇总。 */
  readonly provider: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedTokens: number;
  /** 十进制字符串；null = 估不出价。 */
  readonly costEstimateUsd: string | null;
  /** 十进制字符串（美元）：占订阅套餐的额度；null = 不在套餐上 / 响应没给。 */
  readonly planAllowanceUsd: string | null;
}

/** 聚合的原料：一条发过摘要请求的压缩记录。 */
export interface UsageCompactionSample {
  readonly botId: string;
  /** ISO 时刻；按它的 UTC 日归桶。 */
  readonly createdAt: string;
  readonly modelAccess: ModelAccessMode;
  readonly provider: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedTokens: number;
  /** 十进制字符串；null = 估不出价。 */
  readonly costEstimateUsd: string | null;
}

export interface UsageTotals {
  readonly runs: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedTokens: number;
  /** 自己的 key 上已估价的 Run 与压缩的约花费合计（十进制字符串，托管的不计）。 */
  readonly costEstimateUsd: string;
  /** 估不出价、未计入 `costEstimateUsd` 的 Run 数（托管的不算）。 */
  readonly unpricedRuns: number;
  /** 压缩次数（发过摘要请求的）。 */
  readonly compactions: number;
  /** 估不出价的压缩次数（托管的不算）。 */
  readonly unpricedCompactions: number;
  /** 订阅套餐上的 Run 数（不进 `costEstimateUsd`，也不算 `unpricedRuns`，ADR-0287 §8）。 */
  readonly planRuns: number;
  /** 套餐 Run 占订阅额度的合计（十进制字符串，USD；响应没给 allowance 的 Run 不加）。 */
  readonly planAllowanceUsd: string;
}

export interface UsageBucket extends UsageTotals {
  /** UTC 日 `YYYY-MM-DD`。 */
  readonly day: string;
  readonly botId: string;
}

export interface UsageRollup {
  /** 新日在前，同日按 botId。 */
  readonly buckets: readonly UsageBucket[];
  readonly totals: UsageTotals;
}

interface Accumulator {
  runs: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  cost: ReturnType<typeof safeBN>;
  unpricedRuns: number;
  compactions: number;
  unpricedCompactions: number;
  planRuns: number;
  planAllowance: ReturnType<typeof safeBN>;
}

function emptyAccumulator(): Accumulator {
  return {
    runs: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    cost: safeBN(0),
    unpricedRuns: 0,
    compactions: 0,
    unpricedCompactions: 0,
    planRuns: 0,
    planAllowance: safeBN(0),
  };
}

/** Run 与压缩共用的一条用量。 */
interface UsageSample {
  readonly kind: "run" | "compaction";
  readonly botId: string;
  readonly at: string;
  readonly modelAccess: ModelAccessMode;
  readonly provider: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedTokens: number;
  readonly costEstimateUsd: string | null;
  readonly planAllowanceUsd: string | null;
}

/** 这家是不是订阅套餐（model-access 的模型目录说了算，组合根注入；核心不依赖 model-access）。 */
export type SubscriptionProviderOf = (provider: string) => boolean;

function accumulate(
  into: Accumulator,
  sample: UsageSample,
  isSubscriptionProvider: SubscriptionProviderOf,
): void {
  if (sample.kind === "run") into.runs += 1;
  else into.compactions += 1;
  into.inputTokens += sample.inputTokens;
  into.outputTokens += sample.outputTokens;
  into.cachedTokens += sample.cachedTokens;
  if (sample.modelAccess === "hosted") return;
  // 订阅套餐：额度单独汇总，不混进按量付费的约花费，也不算「无法估价」（ADR-0287 §8）
  if (isSubscriptionProvider(sample.provider)) {
    if (sample.kind === "run") into.planRuns += 1;
    if (sample.planAllowanceUsd !== null)
      into.planAllowance = into.planAllowance.plus(sample.planAllowanceUsd);
    return;
  }
  if (sample.costEstimateUsd !== null) into.cost = into.cost.plus(sample.costEstimateUsd);
  else if (sample.kind === "run") into.unpricedRuns += 1;
  else into.unpricedCompactions += 1;
}

function totalsOf(acc: Accumulator): UsageTotals {
  return {
    runs: acc.runs,
    inputTokens: acc.inputTokens,
    outputTokens: acc.outputTokens,
    cachedTokens: acc.cachedTokens,
    costEstimateUsd: acc.cost.toFixed(),
    unpricedRuns: acc.unpricedRuns,
    compactions: acc.compactions,
    unpricedCompactions: acc.unpricedCompactions,
    planRuns: acc.planRuns,
    planAllowanceUsd: acc.planAllowance.toFixed(),
  };
}

/** 按 UTC 日 × bot 归桶并求合计。 */
export function rollupUsage(
  runs: readonly UsageRunSample[],
  compactions: readonly UsageCompactionSample[],
  isSubscriptionProvider: SubscriptionProviderOf,
): UsageRollup {
  const samples: UsageSample[] = [
    ...runs.map((run) => ({ ...run, kind: "run" as const, at: run.startedAt })),
    ...compactions.map((record) => ({
      ...record,
      planAllowanceUsd: null,
      kind: "compaction" as const,
      at: record.createdAt,
    })),
  ];
  const buckets = new Map<string, { day: string; botId: string; acc: Accumulator }>();
  const total = emptyAccumulator();
  for (const sample of samples) {
    const day = sample.at.slice(0, 10);
    const key = `${day}\u0000${sample.botId}`;
    let bucket = buckets.get(key);
    if (bucket === undefined) {
      bucket = { day, botId: sample.botId, acc: emptyAccumulator() };
      buckets.set(key, bucket);
    }
    accumulate(bucket.acc, sample, isSubscriptionProvider);
    accumulate(total, sample, isSubscriptionProvider);
  }
  return {
    buckets: [...buckets.values()]
      .sort((a, b) =>
        a.day === b.day ? a.botId.localeCompare(b.botId) : b.day.localeCompare(a.day),
      )
      .map(({ day, botId, acc }) => ({ day, botId, ...totalsOf(acc) })),
    totals: totalsOf(total),
  };
}

/** 用量查询窗口：闭区间 `[from, to]` 的 UTC 日，及对应的 `runs.started_at` 半开区间 `[fromIso, toIso)`。 */
export interface UsageWindow {
  readonly from: string;
  readonly to: string;
  readonly fromIso: string;
  readonly toIso: string;
}

export type UsageWindowResult =
  | { readonly ok: true; readonly window: UsageWindow }
  | { readonly ok: false; readonly error: "INVALID_DAY" | "INVALID_RANGE" | "RANGE_TOO_LONG" };

function parseUtcDay(day: string): number | null {
  if (!UTC_DAY.test(day)) return null;
  const ms = Date.parse(`${day}T00:00:00.000Z`);
  // 2026-02-30 这类会被 Date 顺延，回写对不上即非法。
  return Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== day ? null : ms;
}

/**
 * `GET /usage?from&to`（UTC 日，闭区间）→ 查询窗口。缺省 = 含今天的近 7 日；只给一端时另一端按缺省窗口补齐；
 * 跨度 ≤ 90 天（`runs` 保留期）。
 */
export function resolveUsageWindow(
  query: { readonly from?: string | undefined; readonly to?: string | undefined },
  now: Date,
): UsageWindowResult {
  const span = (USAGE_DEFAULT_WINDOW_DAYS - 1) * DAY_MS;
  const today = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);
  const to = query.to === undefined ? null : parseUtcDay(query.to);
  const from = query.from === undefined ? null : parseUtcDay(query.from);
  if ((query.to !== undefined && to === null) || (query.from !== undefined && from === null)) {
    return { ok: false, error: "INVALID_DAY" };
  }
  const toMs = to ?? (from === null ? today : Math.min(from + span, today));
  const fromMs = from ?? toMs - span;
  if (fromMs > toMs) return { ok: false, error: "INVALID_RANGE" };
  if ((toMs - fromMs) / DAY_MS + 1 > USAGE_MAX_WINDOW_DAYS) {
    return { ok: false, error: "RANGE_TOO_LONG" };
  }
  return {
    ok: true,
    window: {
      from: new Date(fromMs).toISOString().slice(0, 10),
      to: new Date(toMs).toISOString().slice(0, 10),
      fromIso: new Date(fromMs).toISOString(),
      toIso: new Date(toMs + DAY_MS).toISOString(),
    },
  };
}
