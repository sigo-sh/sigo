// 群管理面板（SIGLA-2333 照 `web-group-settings*` 稿；mobile 设置屏 SIGLA-2334 同口径）：分区按角色裁、成员 ⋯ 菜单、
// 禁言档位、白名单 / 屏蔽词草稿校验、邀请链接状态、举报按目标聚合。两壳只渲染与本地化。
//  * 自动群 / 官方群（ADR-0278 §5）：owner 是 Sigla 运营，用户最高按 moderator 算，没有 Channels / Invites / Reports，资料只读。
//  * 处置一律「高一级才能处置低一级」；移出 / 封禁 admin 起，禁言 moderator 起（上限 moderator 7 天、admin 及以上 28 天）。
import {
  GROUP_BLOCKED_TERM_LIMIT,
  GROUP_BLOCKED_TERM_MAX_LENGTH,
} from "../group/groupBlockedTerms";
import {
  GROUP_LINK_HOST_LIMIT,
  groupLinkHostAllowed,
  isPlatformBlockedLinkHost,
  normalizeGroupLinkHost,
  PLATFORM_LINK_HOSTS,
} from "../group/groupLinks";
import { groupRoleRank } from "../group/groupRoles";
import {
  REPORT_REASONS,
  type GroupOrigin,
  type GroupRole,
  type GroupVisibility,
  type ReportReason,
} from "../social.types";
import type { GroupInviteLinkView, GroupReportView } from "../value-objects/groupProtocol";

export type GroupSettingsSectionKey =
  "profile" | "channels" | "members" | "invites" | "requests" | "moderation" | "reports";

/** 左栏分组：Group / Access / Safety。 */
export type GroupSettingsNavGroup = "group" | "access" | "safety";

export interface GroupSettingsSection {
  readonly key: GroupSettingsSectionKey;
  readonly group: GroupSettingsNavGroup;
}

export interface GroupSettingsSubject {
  readonly role: GroupRole;
  readonly origin: GroupOrigin;
  readonly visibility: GroupVisibility;
}

/** 自动群（币种 / outcome）由 Sigla 运营托管。 */
export function groupSettingsManaged(origin: GroupOrigin): boolean {
  return origin !== "user";
}

/** 面板里按哪一级角色裁（自动群用户最高 moderator）。 */
export function groupSettingsEffectiveRole(role: GroupRole, origin: GroupOrigin): GroupRole {
  return groupSettingsManaged(origin) && groupRoleRank(role) > groupRoleRank("moderator")
    ? "moderator"
    : role;
}

/** 面板能力：资料可编辑 / owner 专属（转让、解散）/ 可移出封禁 / 可复核申诉。 */
export interface GroupSettingsAbilities {
  readonly role: GroupRole;
  readonly managed: boolean;
  readonly canEdit: boolean;
  readonly isOwner: boolean;
  readonly canModerate: boolean;
  readonly canRemove: boolean;
  readonly canReviewAppeals: boolean;
}

export function groupSettingsAbilitiesOf(input: {
  readonly role: GroupRole;
  readonly origin: GroupOrigin;
}): GroupSettingsAbilities {
  const managed = groupSettingsManaged(input.origin);
  const role = groupSettingsEffectiveRole(input.role, input.origin);
  const rank = groupRoleRank(role);
  return {
    role,
    managed,
    canEdit: !managed && rank >= groupRoleRank("admin"),
    isOwner: !managed && role === "owner",
    canModerate: rank >= groupRoleRank("moderator"),
    canRemove: !managed && rank >= groupRoleRank("admin"),
    canReviewAppeals: !managed && rank >= groupRoleRank("admin"),
  };
}

export function groupSettingsSectionsOf(
  subject: GroupSettingsSubject,
): readonly GroupSettingsSection[] {
  const ability = groupSettingsAbilitiesOf(subject);
  const sections: GroupSettingsSection[] = [{ key: "profile", group: "group" }];
  if (ability.canEdit) sections.push({ key: "channels", group: "group" });
  sections.push({ key: "members", group: "group" });
  if (!ability.managed) sections.push({ key: "invites", group: "access" });
  if (subject.visibility === "private" && ability.canModerate)
    sections.push({ key: "requests", group: "access" });
  if (ability.canModerate) sections.push({ key: "moderation", group: "safety" });
  if (ability.canModerate && !ability.managed) sections.push({ key: "reports", group: "safety" });
  return sections;
}

/** 想去的分区不在可见清单里（深链 / 角色变了）就回 Profile。 */
export function groupSettingsSectionOf(
  sections: readonly GroupSettingsSection[],
  wanted: GroupSettingsSectionKey | null,
): GroupSettingsSectionKey {
  return wanted !== null && sections.some((section) => section.key === wanted) ? wanted : "profile";
}

/** 成员 ⋯ 菜单的动作（View profile 恒在，壳自己加）。 */
export type GroupMemberRoleAction =
  "make-moderator" | "remove-moderator" | "make-admin" | "remove-admin" | "transfer";
export type GroupMemberModerationAction = "mute" | "unmute" | "kick" | "ban";

export interface GroupMemberActions {
  readonly roles: readonly GroupMemberRoleAction[];
  readonly moderation: readonly GroupMemberModerationAction[];
}

/**
 * 对一个成员能做什么；`null` = 不给 ⋯ 菜单（自己、同级 / 向上、普通成员看别人）。
 * 目标正在禁言时多给「解除禁言」（SIGLA-2334，同禁言门槛）。
 */
export function groupMemberActionsOf(input: {
  readonly actorRole: GroupRole;
  readonly origin: GroupOrigin;
  readonly targetRole: GroupRole;
  readonly isSelf: boolean;
  readonly targetMuted?: boolean;
}): GroupMemberActions | null {
  const ability = groupSettingsAbilitiesOf({ role: input.actorRole, origin: input.origin });
  const rank = groupRoleRank(ability.role);
  if (input.isSelf || !ability.canModerate || rank <= groupRoleRank(input.targetRole)) return null;
  const roles: GroupMemberRoleAction[] = [];
  if (ability.canEdit && input.targetRole === "member") roles.push("make-moderator");
  if (ability.canEdit && input.targetRole === "moderator") roles.push("remove-moderator");
  if (ability.isOwner && input.targetRole === "moderator") roles.push("make-admin");
  if (ability.isOwner && input.targetRole === "admin") roles.push("remove-admin");
  if (ability.isOwner) roles.push("transfer");
  const moderation: GroupMemberModerationAction[] = ["mute"];
  if (input.targetMuted === true) moderation.push("unmute");
  if (ability.canRemove) moderation.push("kick", "ban");
  return { roles, moderation };
}

/** 禁言档位（秒）：10 分钟 / 1 小时 / 1 天 / 7 天，admin 及以上再加 28 天（ADR-0282 §4）。 */
const MUTE_TIERS_SECONDS = [600, 3_600, 86_400, 604_800] as const;
const MUTE_ADMIN_TIER_SECONDS = 2_419_200;

export function groupMuteDurationsOf(actorRole: GroupRole): readonly number[] {
  return groupRoleRank(actorRole) >= groupRoleRank("admin")
    ? [...MUTE_TIERS_SECONDS, MUTE_ADMIN_TIER_SECONDS]
    : MUTE_TIERS_SECONDS;
}

/** 白名单草稿的问题：`exists` 是提示（平台 / 本群已放行，含子域），其余是错误。 */
export type GroupLinkHostDraftIssue = "invalid" | "blocked" | "exists" | "limit";

export function groupLinkHostDraftIssueOf(
  existing: readonly string[],
  draft: string,
): {
  readonly issue: GroupLinkHostDraftIssue | null;
  readonly host: string | null;
  /** `exists` 时是谁放行的：平台白名单（Sigla）还是本群追加项。 */
  readonly allowedBy: "sigla" | "group" | null;
} {
  if (existing.length >= GROUP_LINK_HOST_LIMIT)
    return { issue: "limit", host: null, allowedBy: null };
  const host = normalizeGroupLinkHost(draft);
  if (host === null) return { issue: "invalid", host: null, allowedBy: null };
  if (isPlatformBlockedLinkHost(host)) return { issue: "blocked", host, allowedBy: null };
  if (groupLinkHostAllowed(host, PLATFORM_LINK_HOSTS))
    return { issue: "exists", host, allowedBy: "sigla" };
  if (groupLinkHostAllowed(host, existing)) return { issue: "exists", host, allowedBy: "group" };
  return { issue: null, host, allowedBy: null };
}

/** 屏蔽词草稿的问题：`duplicate` 是提示（不区分大小写），其余是错误。 */
export type GroupBlockedTermDraftIssue = "invalid" | "wildcard" | "duplicate" | "limit";

export function groupBlockedTermDraftIssueOf(
  existing: readonly string[],
  draft: string,
): { readonly issue: GroupBlockedTermDraftIssue | null; readonly term: string | null } {
  if (existing.length >= GROUP_BLOCKED_TERM_LIMIT) return { issue: "limit", term: null };
  const term = draft.normalize("NFKC").trim();
  if (term === "" || [...term].length > GROUP_BLOCKED_TERM_MAX_LENGTH)
    return { issue: "invalid", term: null };
  if (term.replace(/\*/g, "") === "") return { issue: "wildcard", term: null };
  const folded = term.toLocaleLowerCase();
  if (existing.some((entry) => entry.normalize("NFKC").toLocaleLowerCase() === folded))
    return { issue: "duplicate", term };
  return { issue: null, term };
}

export type GroupInviteLinkStatus = "active" | "expired" | "revoked" | "used-up";

/** 邀请链接的状态标签：撤销 > 过期 > 用完；服务端说可用就是可用。 */
export function groupInviteLinkStatusOf(
  link: GroupInviteLinkView,
  nowMs: number,
): GroupInviteLinkStatus {
  if (link.revokedAt !== null) return "revoked";
  if (link.active) return "active";
  if (link.expiresAt !== null && Date.parse(link.expiresAt) <= nowMs) return "expired";
  if (link.maxUses !== null && link.uses >= link.maxUses) return "used-up";
  // 服务端判不可用但三条都不中（时钟偏差：服务端已到期、本机还没到）→ 按过期显示。
  return "expired";
}

/** 举报卡（Open 分区）：同一条消息 / 同一个人 / 群本身的多份举报合成一张。举报人匿名，只给编号与备注。 */
export interface GroupReportCard {
  readonly key: string;
  readonly targetKind: GroupReportView["targetKind"];
  readonly targetUserId: string | null;
  readonly targetChannelId: string | null;
  readonly targetMessageId: string | null;
  /** 证据快照（消息举报；取最早那份，举报那一刻冻结）。 */
  readonly evidence: GroupReportView["evidence"];
  readonly reportIds: readonly string[];
  /** 原因分布：人数多的在前，同数按原因枚举顺序。 */
  readonly reasons: readonly { readonly reason: ReportReason; readonly count: number }[];
  readonly notes: readonly { readonly reporterNumber: number; readonly detail: string }[];
  readonly firstAt: string;
  readonly latestAt: string;
  /** 含优先类原因（scam / impersonation / illegal）：Sigla 也会复核，staff 处理不关单。 */
  readonly priority: boolean;
}

function reportTargetKeyOf(report: GroupReportView): string {
  if (report.targetKind === "user") return `user:${report.targetUserId ?? ""}`;
  if (report.targetKind === "group") return "group";
  return `message:${report.targetMessageId ?? report.reportId}`;
}

export function groupReportCardsOf(
  reports: readonly GroupReportView[],
): readonly GroupReportCard[] {
  const buckets = new Map<string, GroupReportView[]>();
  for (const report of reports) {
    const key = reportTargetKeyOf(report);
    buckets.set(key, [...(buckets.get(key) ?? []), report]);
  }
  const cards = [...buckets.entries()].map(([key, bucket]): GroupReportCard => {
    const sorted = [...bucket].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    const first = sorted[0]!;
    const counts = new Map<ReportReason, number>();
    for (const report of sorted) counts.set(report.reason, (counts.get(report.reason) ?? 0) + 1);
    return {
      key,
      targetKind: first.targetKind,
      targetUserId: first.targetUserId,
      targetChannelId: first.targetChannelId,
      targetMessageId: first.targetMessageId,
      evidence: sorted.find((report) => report.evidence !== null)?.evidence ?? null,
      reportIds: sorted.map((report) => report.reportId),
      reasons: [...counts.entries()]
        .map(([reason, count]) => ({ reason, count }))
        .sort(
          (a, b) =>
            b.count - a.count ||
            REPORT_REASONS.indexOf(a.reason) - REPORT_REASONS.indexOf(b.reason),
        ),
      notes: sorted
        .filter((report) => report.detail !== null && report.detail.trim() !== "")
        .map((report) => ({ reporterNumber: report.reporterNumber, detail: report.detail! }))
        .sort((a, b) => a.reporterNumber - b.reporterNumber),
      firstAt: first.createdAt,
      latestAt: sorted.at(-1)!.createdAt,
      priority: sorted.some((report) => report.opsOnly),
    };
  });
  return cards.sort((a, b) => Date.parse(b.latestAt) - Date.parse(a.latestAt));
}

/** 到某时刻还剩几秒（向上取整）；已过 / 坏值 / 缺省 = null。禁言剩余、防突袭剩余共用。 */
export function groupSecondsUntil(iso: string | null | undefined, nowMs: number): number | null {
  if (iso === null || iso === undefined) return null;
  const at = Date.parse(iso);
  if (!Number.isFinite(at) || at <= nowMs) return null;
  // 向上取整到秒（同 groupThreadStatus 的 secondsUntil：时长不是金融值，用整数截断）。
  return Math.trunc((at - nowMs + 999) / 1000);
}

/** 一次禁言处置的时长（秒）= 到期 − 处置时刻；没有到期 / 坏值 = null（申诉卡「Muted for 1 day」）。 */
export function groupTimeoutSecondsOf(createdAt: string, expiresAt: string | null): number | null {
  if (expiresAt === null) return null;
  const seconds = (Date.parse(expiresAt) - Date.parse(createdAt)) / 1000;
  return Number.isFinite(seconds) && seconds > 0 ? Math.trunc(seconds + 0.5) : null;
}

/** Members 分区的分组：staff（owner / admin / moderator）与普通成员；人数优先用服务端首页的 staff 计数。 */
export function groupMemberGroupsOf<T extends { readonly role: GroupRole }>(
  loaded: readonly T[],
  serverStaffCount: number | null,
  memberCount: number,
): {
  readonly staff: readonly T[];
  readonly members: readonly T[];
  readonly staffCount: number;
  readonly memberCount: number;
} {
  const staff = loaded.filter((member) => member.role !== "member");
  const members = loaded.filter((member) => member.role === "member");
  const staffCount = serverStaffCount ?? staff.length;
  return { staff, members, staffCount, memberCount: Math.max(0, memberCount - staffCount) };
}

/** 群规文本 → 逐条（去掉行首的 `1.` / `1)` / `•` / `-` / `*` 编号，空行丢弃）；资料只读态按序号重排。 */
export function groupRuleLinesOf(rules: string | null | undefined): readonly string[] {
  return (rules ?? "")
    .split("\n")
    .map((line) => line.replace(/^\s*(?:\d+[.)]|[•*-])\s*/, "").trim())
    .filter((line) => line !== "");
}

/** 举报卡的处置对象：消息举报 = 消息作者（证据快照里的发送者），用户举报 = 被举报人；群举报没有对象（空串）。 */
export function groupReportTargetOf(card: GroupReportCard): {
  readonly userId: string;
  readonly isMessage: boolean;
} {
  return {
    userId: card.evidence?.senderId ?? card.targetUserId ?? "",
    isMessage: card.targetKind === "group_message" && card.evidence !== null,
  };
}
