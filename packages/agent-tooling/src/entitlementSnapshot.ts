import { z } from "zod";

// 权益快照（ADR-0236 决策 13 / ADR-0239 §6）：最近一次会话带来的 `entitlement`（BILLING_DB `entitlements` + 该档位的
// `plan_features`），所有者 DO 缓存进 SQLite、按 `version` 失效——Routine 由 alarm 触发、身上没有会话，靠它定额度与档位。
// 形状与 `@sigla/users` 的 `SessionEntitlement` 同构（bot 不依赖 users 的 `.` 门，这里自己声明契约并校验）。

/** billing 的免费档键（同 `@sigla/billing` 的 `FREE_PLAN_KEY`；bot 不依赖 billing 包，契约值在此声明）。 */
export const FREE_PLAN_KEY = "free";

/** bot 执行的两项托管权益键（`features.enforced_by = 'bot'`）。 */
export const HOSTED_FEATURE_KEYS = {
  /** limit：每 UTC 日托管额度，micro-USD 整数。 */
  dailyAllowance: "bot.platform_allowance_daily",
  /** flag：托管模式是否路由到高档候选。 */
  premiumModel: "bot.hosted_premium_model",
} as const;

/** flag：所有者能否用云电脑（ADR-0257 §5，`free` = 1；BILLING_DB 0005）。 */
export const COMPUTER_FEATURE_KEY = "bot.computer";

export const EntitlementSnapshotSchema = z.strictObject({
  planKey: z.string().min(1).max(32),
  accessUntil: z.iso.datetime().nullable(),
  /** 0 = 用户没有 `entitlements` 行（按 free 档下发）；有行时 = 该行 version（> 0）。 */
  version: z.int().min(0),
  /** 该档位的全部权益值：limit 是数量（null = 不限），flag 是 0 / 1。 */
  features: z.record(z.string(), z.int().min(0).nullable()),
});

export type EntitlementSnapshot = z.infer<typeof EntitlementSnapshotSchema>;

/** 快照的 `accessUntil` 已过（付费到期、还没有新会话带来新快照）：快照里的付费档权益不再生效。 */
export function entitlementLapsed(snapshot: EntitlementSnapshot, now: Date): boolean {
  return snapshot.accessUntil !== null && Date.parse(snapshot.accessUntil) <= now.getTime();
}
