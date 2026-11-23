import {
  rollupUsage,
  type SubscriptionProviderOf,
  type UsageBucket,
  type UsageTotals,
  type UsageWindow,
} from "../../domain/calculators/usage/usageRollup";
import type { CoreRepositories } from "../../infrastructure/sqlite/coreRepositories";

// `GET /usage` 的线上视图（SIGLA-1665）：只读本所有者 DO 自己的 `runs` 与压缩记录（ADR-0242 §8），按日 × bot 聚合、带 bot 名。
// 删 bot 时其 Run 与压缩记录级联硬删，故每个桶的 bot 都还在。托管的只给次数与 token，不出美元（`rollupUsage`）。

export interface UsageBucketView extends UsageBucket {
  readonly botName: string;
}

export interface UsageView {
  /** 闭区间 UTC 日。 */
  readonly from: string;
  readonly to: string;
  readonly buckets: readonly UsageBucketView[];
  readonly totals: UsageTotals;
}

export function buildUsageView(
  db: Pick<CoreRepositories, "bots" | "runs" | "compactions">,
  window: UsageWindow,
  isSubscriptionProvider: SubscriptionProviderOf,
): UsageView {
  const names = new Map(db.bots.list().map((bot) => [bot.botId, bot.name]));
  const { buckets, totals } = rollupUsage(
    db.runs.listStartedBetween(window.fromIso, window.toIso),
    db.compactions.listUsageBetween(window.fromIso, window.toIso),
    isSubscriptionProvider,
  );
  return {
    from: window.from,
    to: window.to,
    buckets: buckets.map((bucket) => ({ ...bucket, botName: names.get(bucket.botId) ?? "" })),
    totals,
  };
}
