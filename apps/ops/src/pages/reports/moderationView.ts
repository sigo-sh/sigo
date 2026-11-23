/**
 * 举报 / 申诉页的展示派生（SIGLA-2344，照 `web-ops-reports` / `-report` / `-appeals` / `-appeal` 稿）：
 * 名字、目标摘要、剩余时限、处置结果文案。只做格式化，判定都在服务端。
 */
import type {
  DispositionKindWire,
  DispositionWire,
  OpsNamesWire,
  ReportOutcomeWire,
  ReportTargetKind,
  ReportWire,
} from "../../platform/opsApi";
import { actorNameOf, groupNameOf, handleOf } from "../../platform/opsLabels";
import { spanOf, stampUtc } from "../../platform/opsTime";

export const TARGET_KIND_LABEL: Record<ReportTargetKind, string> = {
  dm_message: "DM message",
  group_message: "Group message",
  user: "User",
  group: "Group",
};

/** 关单人：运营 ID，或自建群 staff 的 `group:<groupId>:<userId>`。 */
export function closedByLabel(names: OpsNamesWire, resolvedBy: string | null): string {
  if (resolvedBy === null) return "—";
  const staff = /^group:[^:]+:(.+)$/.exec(resolvedBy);
  if (staff?.[1] !== undefined) return handleOf(names, staff[1]);
  return actorNameOf(names, resolvedBy);
}

/** 队列 / 详情的目标摘要：消息 = 证据正文；用户 = 显示名（@用户名）；群 = 群名。 */
export function reportTitleOf(report: ReportWire, names: OpsNamesWire): string {
  if (report.targetKind === "dm_message" || report.targetKind === "group_message") {
    const evidence = report.evidence;
    if (evidence === null) return "Message";
    if (evidence.body !== null && evidence.body !== "") return evidence.body;
    if (evidence.cardKind !== null) return `${cardKindLabel(evidence.cardKind)} card`;
    if (evidence.attachments.length > 0) return "Image";
    return "Message";
  }
  if (report.targetKind === "user") {
    const user = report.targetUserId === null ? undefined : names.users[report.targetUserId];
    const handle = user?.username ? `@${user.username}` : null;
    if (user?.displayName && handle !== null) return `${user.displayName} (${handle})`;
    return handleOf(names, report.targetUserId);
  }
  return groupNameOf(names, report.targetGroupId);
}

/** 目标所在位置一行：`@作者 · 群名` / `@作者 → @对方` / `Reported in 群名` / 群类型。 */
export function reportWhereOf(report: ReportWire, names: OpsNamesWire): string {
  const author = report.evidence?.senderId ?? report.targetUserId;
  if (report.targetKind === "dm_message")
    return `${handleOf(names, author)} → ${handleOf(names, report.reporterId)}`;
  if (report.targetKind === "group_message")
    return `${handleOf(names, author)} · ${groupNameOf(names, report.targetGroupId)}`;
  if (report.targetKind === "user")
    return `Reported in ${groupNameOf(names, report.targetGroupId)}`;
  const origin =
    report.targetGroupId === null ? undefined : names.groups[report.targetGroupId]?.origin;
  return origin === "user" ? "Self-built group" : origin === undefined ? "Group" : "Auto group";
}

export function cardKindLabel(kind: string): string {
  const label = kind.replace(/_/g, " ");
  return label.charAt(0).toUpperCase() + label.slice(1);
}

const DISPOSITION_LABEL: Record<DispositionKindWire, string> = {
  message_remove: "Removed message",
  message_hold: "Held message for review",
  member_timeout: "Timed out",
  member_kick: "Removed from group",
  member_ban: "Banned from group",
  social_suspend: "Social access suspended",
};

/** 处置结果文案（Outcome 列）：禁言 / 撤权带期限。 */
export function outcomeLabel(outcome: ReportOutcomeWire | DispositionWire): string {
  const base = DISPOSITION_LABEL[outcome.kind];
  if (outcome.kind === "member_timeout" && outcome.expiresAt !== null)
    return `${base} ${spanOf(outcome.createdAt, outcome.expiresAt)}`;
  if (outcome.kind === "social_suspend")
    return outcome.expiresAt === null
      ? `${base} · No end date`
      : `${base} · ${spanOf(outcome.createdAt, outcome.expiresAt)}`;
  return base;
}

/** 申诉成立后会发生什么（ADR-0282 §5）。 */
export function appealEffectsOf(kind: DispositionKindWire): {
  readonly effects: readonly string[];
  readonly accept: string;
} {
  switch (kind) {
    case "message_remove":
      return {
        effects: [
          "The message is restored for everyone.",
          "The removal is marked as a false positive.",
        ],
        accept: "Accept & undo",
      };
    case "message_hold":
      return {
        effects: ["The message shows normally again.", "The hold is marked as a false positive."],
        accept: "Accept & undo",
      };
    case "member_timeout":
      return {
        effects: [
          "The timeout ends now and they can post again.",
          "It’s marked as a false positive.",
        ],
        accept: "Accept & undo",
      };
    case "member_kick":
      return {
        effects: [
          "Nothing to reverse: they can already join again.",
          "The removal is marked as a false positive.",
        ],
        accept: "Accept",
      };
    case "member_ban":
      return {
        effects: ["The ban is lifted and they can join again.", "It’s marked as a false positive."],
        accept: "Accept & undo",
      };
    case "social_suspend":
      return {
        effects: ["They can post in DMs and groups again.", "It’s marked as a false positive."],
        accept: "Accept & undo",
      };
  }
}

/** 处置期限一行：`7 days · ends Nov 19` / `Permanent` / `—`。 */
export function dispositionDurationLabel(disposition: DispositionWire): string {
  if (disposition.kind === "member_ban") return "Permanent";
  if (disposition.kind === "social_suspend" && disposition.expiresAt === null) return "No end date";
  if (disposition.expiresAt === null) return "—";
  return `${spanOf(disposition.createdAt, disposition.expiresAt)} · ends ${stampUtc(disposition.expiresAt).replace(/, \d\d:\d\d UTC$/, "")}`;
}

/** 原处置经哪个面。 */
export function dispositionThroughLabel(disposition: DispositionWire): string {
  if (disposition.source === "system") return "Automated";
  if (disposition.source === "group_staff") return "Group staff";
  return disposition.reportId === null ? "Ops console" : "Ops console · from a report";
}

/** 处置所在：群名 / 私信 / 全站。 */
export function appealWhereOf(
  appeal: { readonly disposition: DispositionWire },
  names: OpsNamesWire,
): string {
  const disposition = appeal.disposition;
  if (disposition.kind === "social_suspend") return "Everywhere on Sigla";
  if (disposition.targetGroupId === null) return "DM";
  const group = names.groups[disposition.targetGroupId];
  const label = groupNameOf(names, disposition.targetGroupId);
  return group === undefined
    ? label
    : `${label} · ${group.origin === "user" ? "self-built" : "auto group"}`;
}
