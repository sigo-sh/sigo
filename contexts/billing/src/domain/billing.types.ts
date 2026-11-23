// 计费 domain 的封闭枚举与读模型类型（ADR-0236）。值域与 BILLING_DB 0001 的 CHECK 一一对应；
// 档位（plan_key）与权益键（feature_key）是会增长的参照表，类型上只是字符串。

/** 档位键，如 `free` / `pro` / `max`；值域在 `plans` 表，不在代码里枚举。 */
export type PlanKey = string;
/** 权益键，如 `bot.routines.max`；值域在 `features` 表。 */
export type FeatureKey = string;

/** 没有 `entitlements` 行的用户就在这一档。 */
export const FREE_PLAN_KEY: PlanKey = "free";

export const PAYMENT_CHANNELS = ["stripe", "apple", "crypto"] as const;
/** 收款通道：iOS 壳内只有 apple；web / 桌面走 stripe 或 crypto（ADR-0236 决策 5）。 */
export type PaymentChannel = (typeof PAYMENT_CHANNELS)[number];

export const PROVIDER_MODES = ["live", "sandbox"] as const;
/** 支付通道模式（docs/data/CONVENTIONS.md 约定 2）；不是部署环境，生产也会收到 Sandbox 收据。 */
export type ProviderMode = (typeof PROVIDER_MODES)[number];

export const PLAN_SUBSCRIPTION_STATUSES = [
  "active",
  "past_due",
  "grace",
  "expired",
  "revoked",
] as const;
export type PlanSubscriptionStatus = (typeof PLAN_SUBSCRIPTION_STATUSES)[number];

/** 仍给访问的付费订阅状态（截止仍以 `access_until` 为准）。 */
export const LIVE_PLAN_SUBSCRIPTION_STATUSES: readonly PlanSubscriptionStatus[] = [
  "active",
  "past_due",
  "grace",
];

export const TRANSACTION_KINDS = [
  "purchase",
  "renewal",
  "upgrade",
  "refund",
  "chargeback",
  "comp",
] as const;
export type TransactionKind = (typeof TRANSACTION_KINDS)[number];

export const CRYPTO_ORDER_STATUSES = [
  "pending",
  "paid",
  "credited",
  "underpaid",
  "expired",
  "canceled",
] as const;
export type CryptoOrderStatus = (typeof CRYPTO_ORDER_STATUSES)[number];

export const PROVIDER_EVENT_CHANNELS = [
  "stripe",
  "apple",
  "crypto",
  "reconcile",
  "manual",
] as const;
/** 通道事件来源：三条收款通道 + 每日对账 + 运维人工动作（授予 / 注销）。 */
export type ProviderEventChannel = (typeof PROVIDER_EVENT_CHANNELS)[number];

export type EntitlementSource = "subscription" | "grant";

/** 参与权益判定的付费订阅切片（`plan_subscriptions` 行的投影）。 */
export interface PlanSubscriptionSnapshot {
  readonly subscriptionId: string;
  readonly planKey: PlanKey;
  readonly status: PlanSubscriptionStatus;
  readonly accessUntil: string;
  readonly endedAt: string | null;
}

/** 参与权益判定的运维授予切片（`entitlement_grants` 行的投影）。 */
export interface EntitlementGrantSnapshot {
  readonly grantId: string;
  readonly planKey: PlanKey;
  readonly startsAt: string;
  /** NULL = 不限期。 */
  readonly endsAt: string | null;
  readonly revokedAt: string | null;
}

/** 档位的排序依据（`plans.rank`，越大越高）。 */
export interface PlanRank {
  readonly planKey: PlanKey;
  readonly rank: number;
}

/** 当前生效的权益（`entitlements` 行去掉 version / computed_at）。null = free。 */
export interface ResolvedEntitlement {
  readonly planKey: PlanKey;
  readonly source: EntitlementSource;
  readonly sourceId: string;
  /** NULL = 不限期的授予。 */
  readonly accessUntil: string | null;
}
