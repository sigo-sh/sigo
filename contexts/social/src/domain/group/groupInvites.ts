// 私密群的进群规则（ADR-0278 §7，SIGLA-2307）：邀请链接（过期 / 次数 / 撤销）、需要审批时的入群申请、
// 成员发出的群邀请（受对方群邀请策略约束），以及私密群 `all` 通知的 60 秒摘要窗口。
// 全是纯函数：群 DO 的写路径与两壳的展示都读同一份判据。

import type { GroupInvitePolicy } from "../socialSettings";

/** 邀请链接过期档（ADR-0278 §7「可设过期与次数」）：never = 不过期。 */
export const GROUP_INVITE_TTLS = ["1d", "7d", "30d", "never"] as const;
export type GroupInviteTtl = (typeof GROUP_INVITE_TTLS)[number];

export const GROUP_INVITE_TTL_MS: Readonly<Record<Exclude<GroupInviteTtl, "never">, number>> = {
  "1d": 86_400_000,
  "7d": 7 * 86_400_000,
  "30d": 30 * 86_400_000,
};

export function isGroupInviteTtl(value: unknown): value is GroupInviteTtl {
  return GROUP_INVITE_TTLS.includes(value as GroupInviteTtl);
}

/** 次数档：1 / 10 / 50 / 不限（null）。入群申请不占次数，审批通过时才算一次。 */
export const GROUP_INVITE_USE_LIMITS = [1, 10, 50] as const;
export type GroupInviteUseLimit = (typeof GROUP_INVITE_USE_LIMITS)[number];

/** 邀请链接的有效期截止时刻；`never` = null。 */
export function groupInviteExpiryOf(ttl: GroupInviteTtl, nowMs: number): string | null {
  return ttl === "never" ? null : new Date(nowMs + GROUP_INVITE_TTL_MS[ttl]).toISOString();
}

/** 邀请链接此刻的拒绝码（null = 可用）。撤销优先于过期与用完：撤销后不再泄露是哪种原因。 */
export type GroupInviteLinkRejection =
  "INVITE_NOT_FOUND" | "INVITE_REVOKED" | "INVITE_EXPIRED" | "INVITE_EXHAUSTED";

export function groupInviteLinkRejection(
  link: {
    readonly exists: boolean;
    readonly revokedAt: string | null;
    readonly expiresAt: string | null;
    readonly uses: number;
    readonly maxUses: number | null;
  },
  nowMs: number,
): GroupInviteLinkRejection | null {
  if (!link.exists) return "INVITE_NOT_FOUND";
  if (link.revokedAt !== null) return "INVITE_REVOKED";
  if (link.expiresAt !== null && link.expiresAt <= new Date(nowMs).toISOString())
    return "INVITE_EXPIRED";
  if (link.maxUses !== null && link.uses >= link.maxUses) return "INVITE_EXHAUSTED";
  return null;
}

/**
 * 群邀请策略（ADR-0252 §2 / ADR-0278 §7）：`everyone` 谁都能邀请我、`following` 只有我关注的人、
 * `nobody` 谁都进不来。策略在发出邀请那一刻判，之后收紧不影响已进 Requests 的邀请（ADR-0252 §21 同理）。
 */
export function groupInvitePolicyAllows(
  policy: GroupInvitePolicy,
  facts: { readonly following: boolean },
): boolean {
  if (policy === "everyone") return true;
  if (policy === "nobody") return false;
  return facts.following;
}

/** 私密群 `all` 通知的合并窗口（ADR-0281 §6）：每人每群每 60 秒至多一条摘要。 */
export const GROUP_DIGEST_WINDOW_MS = 60_000;

/** 摘要窗口到期没有（群 DO 的待发队列按它判到期）。 */
export function groupDigestDue(nextAttemptAtMs: number, nowMs: number): boolean {
  return nextAttemptAtMs <= nowMs;
}

/** 入群申请是否还pending（群页面板只列 pending）。 */
export function isPendingGroupJoinRequest(status: string): boolean {
  return status === "pending";
}
