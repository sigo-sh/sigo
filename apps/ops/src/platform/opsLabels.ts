/**
 * 运营台的名字与类别文案（review B1 / B9：举报、申诉、用户、群、审计各页共用一份）：
 * ID → 可读名字（服务端名字字典查不到就回落短 ID）、举报原因类别、被申诉处置的标题。只做格式化。
 */
import type { DispositionKindWire, OpsNamesWire, ReportReason } from "./opsApi";

/** `@username`；没有用户名退显示名，再退短 ID。 */
export function handleOf(names: OpsNamesWire, userId: string | null): string {
  if (userId === null) return "—";
  const user = names.users[userId];
  if (user?.username) return `@${user.username}`;
  if (user?.displayName) return user.displayName;
  return userId.length > 10 ? `${userId.slice(0, 8)}…` : userId;
}

export function displayNameOf(names: OpsNamesWire, userId: string | null): string {
  if (userId === null) return "—";
  return names.users[userId]?.displayName ?? handleOf(names, userId);
}

/** 处置 / 审计里的「谁」：运营人员名、AutoMod、Auto-hold，其余按用户。 */
export function actorNameOf(names: OpsNamesWire, actorId: string): string {
  if (actorId === "automod") return "AutoMod";
  if (actorId === "auto_hold" || actorId === "system") return "Auto-hold";
  return names.operators[actorId] ?? handleOf(names, actorId);
}

/** 群名；`withKind` 给自动群加「· auto group」（用户 / 审计页照稿）。查不到 = 群 ID。 */
export function groupNameOf(names: OpsNamesWire, groupId: string | null, withKind = false): string {
  if (groupId === null) return "—";
  const group = names.groups[groupId];
  if (group === undefined) return groupId;
  return withKind && group.origin !== "user" ? `${group.name} · auto group` : group.name;
}

export const REPORT_REASONS: readonly ReportReason[] = [
  "spam",
  "harassment",
  "scam",
  "illegal",
  "impersonation",
  "other",
];

/** 举报原因类别 + 处置记录里的自动来源（AutoMod / 社交撤权）。 */
export const REASON_LABEL: Record<string, string> = {
  spam: "Spam",
  harassment: "Harassment",
  scam: "Scam",
  illegal: "Illegal",
  impersonation: "Impersonation",
  other: "Other",
  automod: "AutoMod",
  social_suspension: "Social access",
};

/** scam / impersonation / illegal 进优先队列（ADR-0282 §5），原因色标红。 */
export function isPriorityReason(reason: string): boolean {
  return reason === "scam" || reason === "impersonation" || reason === "illegal";
}

export function reasonTone(reason: string): "bad" | "muted" {
  return isPriorityReason(reason) ? "bad" : "muted";
}

/** 被申诉处置的标题（被处置人视角；申诉页与访问日志共用）。 */
export const APPEAL_ACTION_TITLE: Record<DispositionKindWire, string> = {
  message_remove: "Message removed",
  message_hold: "Message held for review",
  member_timeout: "Timed out",
  member_kick: "Removed from group",
  member_ban: "Banned from group",
  social_suspend: "Social access suspended",
};
