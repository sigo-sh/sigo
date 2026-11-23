// 频道的两个属性（ADR-0278 §6）：受众决定谁能读、发言权决定谁能发。成员资格与角色由群 DO 现场判定后传进来，
// 这里只是表驱动的纯规则。访客（未加入公开群的人）不是成员：能读 `members` 受众的频道，永远不能发言。

import type { ChannelAudience, ChannelPostPolicy, GroupRole } from "../social.types";
import { isGroupStaff } from "./groupRoles";

/** 读者：成员（带角色）或访客。私密群没有访客，由领票时挡住，不在这里判。 */
export type GroupReader =
  { readonly kind: "member"; readonly role: GroupRole } | { readonly kind: "viewer" };

export function canReadGroupChannel(reader: GroupReader, audience: ChannelAudience): boolean {
  if (audience === "members") return true;
  return reader.kind === "member" && isGroupStaff(reader.role);
}

/**
 * 发送被拒的原因（ADR-0282 §2 R1 资格 + 其余规则 R2–R11 在 `groupSendRules` 里接着判）。
 * `SOCIAL_SUSPENDED` / `TIMED_OUT` / `TERMS_REQUIRED` 是平台 / 成员快照上的门（SIGLA-2302）。
 */
export const GROUP_POST_DENIALS = [
  "NOT_MEMBER",
  "CHANNEL_READ_ONLY",
  "GROUP_ARCHIVED",
  "SOCIAL_SUSPENDED",
  "TIMED_OUT",
  "TERMS_REQUIRED",
] as const;
export type GroupPostDenial = (typeof GROUP_POST_DENIALS)[number];

export interface GroupPostFacts {
  /** 发送者在群里的角色；null = 不是成员（访客 / 已退出 / 从未加入）。 */
  readonly role: GroupRole | null;
  readonly audience: ChannelAudience;
  readonly postPolicy: ChannelPostPolicy;
  readonly archived: boolean;
  /** AutoMod 自动禁言的到期时刻（epoch ms）；省略 / null = 没被禁言。 */
  readonly timedOutUntilMs?: number | null;
  /** 平台级社交撤权快照（ADR-0282 §8）；省略 = 没被撤权。 */
  readonly suspended?: boolean;
  /** 社区规则同意的快照（ADR-0282 §8）；省略 = 按已同意（旧调用点）。 */
  readonly termsAccepted?: boolean;
  /** 判定时刻（TIMED_OUT 到期用）；省略 = 只看有没有设到期。 */
  readonly nowMs?: number;
}

/**
 * 发送资格（规则 R1）：放行 = null，否则给拒绝码。
 * 归档优先于成员资格（归档群对谁都只读）；撤权 / 禁言 / 未同意社区规则排在频道权限之后。
 */
export function groupPostDenialOf(facts: GroupPostFacts): GroupPostDenial | null {
  if (facts.archived) return "GROUP_ARCHIVED";
  if (facts.role === null) return "NOT_MEMBER";
  if (!canReadGroupChannel({ kind: "member", role: facts.role }, facts.audience))
    return "NOT_MEMBER";
  if (facts.postPolicy === "staff" && !isGroupStaff(facts.role)) return "CHANNEL_READ_ONLY";
  if (facts.suspended === true) return "SOCIAL_SUSPENDED";
  if (
    facts.timedOutUntilMs != null &&
    (facts.nowMs === undefined || facts.nowMs < facts.timedOutUntilMs)
  )
    return "TIMED_OUT";
  if (facts.termsAccepted === false) return "TERMS_REQUIRED";
  return null;
}
