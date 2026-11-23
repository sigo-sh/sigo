import { readSessionEntitlement } from "@sigla/billing/server";
import type { SessionEntitlement } from "@sigla/users/server";

import type { Env } from "../../bindings";

/**
 * 会话验证顺带下发的权益（ADR-0236 决策 13 / ADR-0239 §6，SIGLA-1950）。BILLING_DB 没绑 / 读失败 → undefined，不挡会话：
 * 执行方 DO 保留上一次的快照（从未有过 = free）。会话验证每次直查，这里同样不缓存，升级 / 到期下一个请求即生效。
 */
export async function sessionEntitlementFor(
  env: Env,
  userId: string,
): Promise<SessionEntitlement | undefined> {
  if (!env.BILLING_DB) return undefined;
  try {
    return await readSessionEntitlement(env.BILLING_DB.withSession("first-primary"), userId);
  } catch {
    console.error(JSON.stringify({ event: "session_entitlement_read_failed" }));
    return undefined;
  }
}
