// 权益判定（ADR-0236 决策 11）：从付费订阅与运维授予重算 `entitlements` 投影。纯函数，处理器在同一 db.batch 里写回。

import {
  LIVE_PLAN_SUBSCRIPTION_STATUSES,
  type EntitlementGrantSnapshot,
  type PlanRank,
  type PlanSubscriptionSnapshot,
  type ResolvedEntitlement,
} from "./billing.types";

/** 截止比较：null（不限期）晚于任何时刻；ISO UTC 字符串比较即时间比较。 */
function laterThan(a: string | null, b: string | null): boolean {
  if (a === b) return false;
  if (a === null) return true;
  if (b === null) return false;
  return a > b;
}

function isLiveSubscription(subscription: PlanSubscriptionSnapshot, now: string): boolean {
  return (
    LIVE_PLAN_SUBSCRIPTION_STATUSES.includes(subscription.status) &&
    subscription.endedAt === null &&
    subscription.accessUntil > now
  );
}

function isLiveGrant(grant: EntitlementGrantSnapshot, now: string): boolean {
  return (
    grant.revokedAt === null &&
    grant.startsAt <= now &&
    (grant.endsAt === null || grant.endsAt > now)
  );
}

/**
 * 当前生效的权益；null = free（`entitlements` 没行）。
 * 多个来源同时有效时取 `plans.rank` 最高的档位；同档取截止更晚者（不限期最晚）。
 * 订阅仍给访问 = 状态 active / past_due / grace、未结束、`access_until` 在 now 之后；
 * 授予生效 = 未撤销且 now ∈ [starts_at, ends_at)。
 */
export function resolveEntitlement(
  subscriptions: readonly PlanSubscriptionSnapshot[],
  grants: readonly EntitlementGrantSnapshot[],
  plans: readonly PlanRank[],
  now: string,
): ResolvedEntitlement | null {
  const rankOf = (planKey: string): number => {
    const plan = plans.find((candidate) => candidate.planKey === planKey);
    if (plan === undefined) throw new Error(`resolveEntitlement: unknown plan ${planKey}`);
    return plan.rank;
  };

  const candidates: ResolvedEntitlement[] = [
    ...subscriptions
      .filter((subscription) => isLiveSubscription(subscription, now))
      .map((subscription): ResolvedEntitlement => ({
        planKey: subscription.planKey,
        source: "subscription",
        sourceId: subscription.subscriptionId,
        accessUntil: subscription.accessUntil,
      })),
    ...grants
      .filter((grant) => isLiveGrant(grant, now))
      .map((grant): ResolvedEntitlement => ({
        planKey: grant.planKey,
        source: "grant",
        sourceId: grant.grantId,
        accessUntil: grant.endsAt,
      })),
  ];

  let best: { readonly entitlement: ResolvedEntitlement; readonly rank: number } | null = null;
  for (const entitlement of candidates) {
    const rank = rankOf(entitlement.planKey);
    if (
      best === null ||
      rank > best.rank ||
      (rank === best.rank && laterThan(entitlement.accessUntil, best.entitlement.accessUntil))
    ) {
      best = { entitlement, rank };
    }
  }
  return best?.entitlement ?? null;
}
