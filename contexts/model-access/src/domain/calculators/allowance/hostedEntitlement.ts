import {
  entitlementLapsed,
  FREE_PLAN_KEY,
  HOSTED_FEATURE_KEYS,
  type EntitlementSnapshot,
} from "@sigla/agent-tooling";

import type { HostedTier } from "../../value-objects/model/hostedRouting";

// 托管侧读权益快照（ADR-0239 §6）：档位决定路由（standard / premium），权益值决定每日额度。纯函数，DO 每次用到现算。

export interface HostedEntitlement {
  /** 从未带过会话、快照已过期、或 `free` 档：额度按 free 口径定（KV 运营覆盖优先）。 */
  readonly free: boolean;
  readonly tier: HostedTier;
  /**
   * 权益 `bot.platform_allowance_daily`（micro-USD 整数的十进制串）；null = 快照里没有这一项，由调用方用缺省。billing 的 limit 以
   * NULL 表示「不限」，但平台出钱的托管额度**不支持不限**：值为 NULL 同样按缺省（fail-closed，花费上限由熔断兜，ADR-0239 §8）。
   */
  readonly dailyAllowanceMicroUsd: string | null;
}

const FREE: HostedEntitlement = { free: true, tier: "standard", dailyAllowanceMicroUsd: null };

/**
 * 快照 → 此刻生效的托管权益。快照的 `accessUntil` 已过（付费到期、还没有新会话带来新快照）→ 按 free，不让过期的付费档继续生效。
 */
export function hostedEntitlementOf(
  snapshot: EntitlementSnapshot | null,
  now: Date,
): HostedEntitlement {
  if (snapshot === null) return FREE;
  if (entitlementLapsed(snapshot, now)) return FREE;
  const daily = snapshot.features[HOSTED_FEATURE_KEYS.dailyAllowance];
  return {
    free: snapshot.planKey === FREE_PLAN_KEY,
    tier: snapshot.features[HOSTED_FEATURE_KEYS.premiumModel] === 1 ? "premium" : "standard",
    // 权益值是 D1 INTEGER（micro-USD），出 schema 即转十进制串，不以 number 往下传（铁律 3）。
    dailyAllowanceMicroUsd: daily === undefined || daily === null ? null : String(daily),
  };
}
