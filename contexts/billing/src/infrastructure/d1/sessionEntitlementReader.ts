import { FREE_PLAN_KEY } from "../../domain/billing.types";
import type { BillingD1 } from "./d1.types";

// 随会话下发的权益（ADR-0236 决策 13）：`entitlements` 投影 + 该档位的 `plan_features`，由 apps/server 的 SessionRpc 装进
// `VerifiedSession.entitlement`（形状即 `@sigla/users` 的 `SessionEntitlement`）。执行方 DO 按 `version` 失效缓存、自己计数。

/** 下发给执行方的权益快照。没有 `entitlements` 行 = `free` 档、`version` 0。 */
export interface SessionEntitlementProjection {
  readonly planKey: string;
  readonly accessUntil: string | null;
  readonly version: number;
  /** `feature_key` → limit 数量（null = 不限）/ flag 0 | 1，按键排序（执行方据整体比较判变化）。 */
  readonly features: Readonly<Record<string, number | null>>;
}

/**
 * 读一个用户此刻的权益快照：先读投影、再按档位读权益值（两次顺序读；会话验证本就每次直查 USER_DB，多两条主键 / 索引读可接受）。
 * 库不可用时抛错，由调用方决定降级。
 */
export async function readSessionEntitlement(
  db: BillingD1,
  userId: string,
): Promise<SessionEntitlementProjection> {
  const row = await db
    .prepare("SELECT plan_key, access_until, version FROM entitlements WHERE user_id = ?")
    .bind(userId)
    .first<{ plan_key: string; access_until: string | null; version: number }>();
  const planKey = row?.plan_key ?? FREE_PLAN_KEY;
  const { results } = await db
    .prepare("SELECT feature_key, value FROM plan_features WHERE plan_key = ? ORDER BY feature_key")
    .bind(planKey)
    .all<{ feature_key: string; value: number | null }>();
  return {
    planKey,
    accessUntil: row?.access_until ?? null,
    version: row?.version ?? 0,
    features: Object.fromEntries(results.map((feature) => [feature.feature_key, feature.value])),
  };
}
