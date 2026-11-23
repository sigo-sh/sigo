// 群角色梯子（ADR-0278 §5）：固定四级 owner > admin > moderator > member，v1 不做自定义角色与权限位。
// 处置一律「高一级才能处置低一级」：moderator 不能禁言 moderator，admin 不能移出 admin。

import type { GroupRole } from "../social.types";

const ROLE_RANK: Readonly<Record<GroupRole, number>> = {
  member: 0,
  moderator: 1,
  admin: 2,
  owner: 3,
};

export function groupRoleRank(role: GroupRole): number {
  return ROLE_RANK[role];
}

/** moderator 及以上 = staff（能看 staff 频道、能在公告频道发言）。 */
export function isGroupStaff(role: GroupRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.moderator;
}

/** `actor` 能否处置 `target`：严格高一级，同级与越级向上都不行。 */
export function canActOnGroupMember(actor: GroupRole, target: GroupRole): boolean {
  return ROLE_RANK[actor] > ROLE_RANK[target];
}
