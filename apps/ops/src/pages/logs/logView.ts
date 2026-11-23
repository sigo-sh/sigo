/**
 * 审计 / 访问日志页的纯派生（照 `web-ops-audit` / `web-ops-access-log` 稿，SIGLA-2347）：
 * 时间窗、动作名、目标显示与跳转、Before / After 两栏、访问日志的条目说明与 About。只做格式化，不发请求。
 */
import {
  OPERATOR_ROLE_LABEL,
  type OperatorCardWire,
  type OperatorRole,
  type OpsAccessWire,
  type OpsAuditWire,
  type OpsMergedGroupAuditWire,
  type OpsNamesWire,
} from "../../platform/opsApi";
import { auditActionOf, auditActorOf } from "../../platform/opsGroupAudit";
import { APPEAL_ACTION_TITLE, groupNameOf, handleOf, REASON_LABEL } from "../../platform/opsLabels";
import { opsPageAllowed, type OpsNavKey } from "../../platform/opsNav";
import { opsPaths } from "../../platform/opsRouter";
import { spanOf } from "../../platform/opsTime";

// ── 时间窗 ───────────────────────────────────────────────────────────────────────────────────────────

export type LogRangeKey = "24h" | "7d" | "30d" | "1y" | "custom";

export const LOG_RANGES: readonly {
  readonly key: LogRangeKey;
  readonly label: string;
}[] = [
  { key: "24h", label: "Last 24 hours" },
  { key: "7d", label: "Last 7 days" },
  { key: "30d", label: "Last 30 days" },
  { key: "1y", label: "Last 12 months" },
  { key: "custom", label: "Custom range…" },
];

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const RANGE_MS: Record<Exclude<LogRangeKey, "custom">, number> = {
  "24h": DAY_MS,
  "7d": 7 * DAY_MS,
  "30d": 30 * DAY_MS,
  "1y": 365 * DAY_MS,
};

export interface LogRange {
  readonly key: LogRangeKey;
  readonly since: string | null;
  readonly until: string | null;
  /** 自定义区间的起止日（`YYYY-MM-DD`，UTC，含首尾两天）。 */
  readonly from: string;
  readonly to: string;
}

/** 一个页签的筛选：人（`anyone` = 不筛）、目标查询词、时间窗。 */
export interface LogFilterState {
  readonly who: string;
  readonly target: string;
  readonly range: LogRange;
}

export function defaultLogFilter(nowMs: number): LogFilterState {
  return { who: "anyone", target: "", range: presetRange("7d", nowMs) };
}

export function isFiltered(filter: LogFilterState): boolean {
  return filter.who !== "anyone" || filter.target !== "" || filter.range.key !== "7d";
}

/** 选预设时按此刻算一次 `since`（存进状态，查询键不随时钟抖）。 */
export function presetRange(key: Exclude<LogRangeKey, "custom">, nowMs: number): LogRange {
  return {
    key,
    since: new Date(nowMs - RANGE_MS[key]).toISOString(),
    until: null,
    from: "",
    to: "",
  };
}

/** 自定义区间：起日 00:00 UTC 起，止日次日 00:00 UTC 止（不含）；没填的一端不限。 */
export function customRange(from: string, to: string): LogRange {
  const day = /^\d{4}-\d{2}-\d{2}$/;
  const since = day.test(from) ? `${from}T00:00:00.000Z` : null;
  const until = day.test(to)
    ? new Date(Date.parse(`${to}T00:00:00.000Z`) + DAY_MS).toISOString()
    : null;
  return { key: "custom", since, until, from, to };
}

/** 只筛了时间、一条都没有时的空态标题：`Nothing logged in the last 24 hours`。 */
export function emptyRangeTitle(key: LogRangeKey): string {
  if (key === "custom") return "Nothing logged in this range";
  const label = LOG_RANGES.find((range) => range.key === key)?.label ?? "";
  return `Nothing logged in the ${label.toLowerCase()}`;
}

export function countNote(count: number, hasMore: boolean): string {
  if (count === 1 && !hasMore) return "1 entry";
  return `${String(count)}${hasMore ? "+" : ""} entries`;
}

// ── 人 ───────────────────────────────────────────────────────────────────────────────────────────────

/** 「按人」下拉：Anyone + 目录里每个人（停用的标出来，审计里还会出现他们）。 */
export function operatorOptions(
  cards: readonly OperatorCardWire[],
): readonly { readonly value: string; readonly label: string }[] {
  return [
    { value: "anyone", label: "Anyone" },
    ...cards.map((card) => ({
      value: card.operatorId,
      label: card.status === "disabled" ? `${card.displayName} · disabled` : card.displayName,
    })),
  ];
}

export function operatorNameOf(
  cards: readonly OperatorCardWire[],
  names: OpsNamesWire,
  operatorId: string,
): string {
  return (
    cards.find((card) => card.operatorId === operatorId)?.displayName ??
    names.operators[operatorId] ??
    operatorId
  );
}

export function operatorRoleOf(cards: readonly OperatorCardWire[], operatorId: string): string {
  const card = cards.find((item) => item.operatorId === operatorId);
  if (card === undefined) return "";
  return card.status === "disabled"
    ? `${OPERATOR_ROLE_LABEL[card.role]} · disabled`
    : OPERATOR_ROLE_LABEL[card.role];
}

// ── 审计行 ───────────────────────────────────────────────────────────────────────────────────────────

const OPS_ACTION: Record<string, string> = {
  "operator.create": "Added operator",
  "operator.account.bind": "Bound operator account",
  "operator.account.unbind": "Unbound operator account",
  "social.suspend": "Suspended social access",
  "social.unsuspend": "Lifted social suspension",
  "report.resolve": "Resolved report",
  "report.message_remove": "Resolved report · removed message",
  "report.message_hold": "Resolved report · held message",
  "report.message_release": "Resolved report · restored message",
  "report.member_timeout": "Resolved report · timed out",
  "report.member_kick": "Resolved report · removed from group",
  "report.member_ban": "Resolved report · banned from group",
  "report.social_suspend": "Resolved report · suspended social access",
  "appeal.accepted": "Accepted appeal",
  "appeal.rejected": "Rejected appeal",
  "group.label.add": "Added group label",
  "group.label.remove": "Removed group label",
  "group.takedown": "Took down group",
  "group.takedown.undo": "Undid takedown",
  "group.template_override.set": "Set override",
  "group.template_override.clear": "Cleared override",
  "group.bindings.move": "Moved market to group",
  "group.bindings.split": "Split market into its own group",
  "group.merge": "Merged group",
  "group.moderator": "Changed moderator",
  "group.template.save": "Published template",
  "group.platform_terms.save": "Updated blocked terms",
  "group.platform_links.save": "Updated link allowlist",
  "group.official.create": "Created official group",
  "group.official.icon": "Changed official group icon",
};

function isFromTo(value: unknown): value is { from: unknown; to: unknown } {
  return typeof value === "object" && value !== null && "from" in value && "to" in value;
}

function opsActionOf(entry: OpsAuditWire): string {
  if (entry.action === "operator.update") {
    const status = entry.detail["status"];
    if (isFromTo(status))
      return status.to === "disabled" ? "Disabled operator" : "Enabled operator";
    if (isFromTo(entry.detail["role"])) return "Changed operator role";
    return "Changed operator";
  }
  if (entry.action === "report.resolve" && entry.detail["status"] === "dismissed")
    return "Dismissed report";
  return OPS_ACTION[entry.action] ?? entry.action;
}

/** 前后两栏：`{from, to}` 拆进两栏，其余字段只进 After；新建类动作 Before = null。 */
function opsBeforeAfter(entry: OpsAuditWire): {
  before: unknown;
  after: unknown;
} {
  const fields = Object.entries(entry.detail).filter(([key]) => key !== "category");
  if (entry.action.endsWith(".create")) return { before: null, after: Object.fromEntries(fields) };
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  for (const [key, value] of fields) {
    if (isFromTo(value)) {
      before[key] = value.from;
      after[key] = value.to;
    } else after[key] = value;
  }
  return { before: Object.keys(before).length === 0 ? null : before, after };
}

function parseSlice(value: string | null): unknown {
  if (value === null) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

function groupBeforeAfter(entry: OpsMergedGroupAuditWire): {
  before: unknown;
  after: unknown;
} {
  const change = entry.change;
  if (change?.kind === "label")
    return {
      before: { [change.label]: !change.on },
      after: { [change.label]: change.on },
    };
  // 覆盖的 from / to 是字段切片 JSON（`{"joinCooldownSeconds":1800}`，SIGLA-2346）；没有 = 跟随模板。
  if (change?.kind === "override")
    return {
      before: parseSlice(change.from) ?? { [change.field]: null },
      after: parseSlice(change.to) ?? { [change.field]: null },
    };
  if (change?.kind === "role") return { before: null, after: { role: change.role } };
  const after: Record<string, unknown> = {};
  if (entry.targetUserId !== null) after["targetUserId"] = entry.targetUserId;
  if (entry.channelId !== null) after["channelId"] = entry.channelId;
  if (entry.messageId !== null) after["messageId"] = entry.messageId;
  if (entry.expiresAt !== null) after["expiresAt"] = entry.expiresAt;
  return { before: null, after };
}

function pretty(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

export interface AuditRowView {
  readonly key: string;
  readonly source: "ops" | "group";
  readonly createdAt: string;
  readonly who: string;
  readonly via: string;
  readonly action: string;
  readonly code: string;
  readonly target: string;
  readonly targetId: string;
  /** 本角色能打开的页才给链接。 */
  readonly href: string | null;
  readonly category: string | null;
  readonly categoryTone: "bad" | "muted";
  readonly note: string;
  readonly requestId: string;
  readonly before: string;
  readonly beforeEmpty: boolean;
  readonly after: string;
}

function linkFor(role: OperatorRole, page: OpsNavKey, href: string): string | null {
  return opsPageAllowed(role, page) ? href : null;
}

/** 平台配置的版本目标：`asset:v5` / `blocked_terms:v13` / `link_allowlist:v8`（SIGLA-2346）。 */
function versionTarget(targetId: string): {
  readonly name: string;
  readonly version: string;
} {
  const separator = targetId.lastIndexOf(":v");
  if (separator < 0) return { name: targetId, version: "" };
  return {
    name: targetId.slice(0, separator),
    version: targetId.slice(separator + 2),
  };
}

function opsTargetOf(
  entry: OpsAuditWire,
  names: OpsNamesWire,
  cards: readonly OperatorCardWire[],
  role: OperatorRole,
): { target: string; targetId: string; href: string | null } {
  const id = entry.targetId;
  switch (entry.targetKind) {
    case "user":
      return {
        target: handleOf(names, id),
        targetId: `user ${id.slice(0, 8)}`,
        href: linkFor(role, "users", opsPaths.user(id)),
      };
    case "group":
      return {
        target: groupNameOf(names, id, true),
        targetId: id,
        href: linkFor(role, "groups", opsPaths.group(id)),
      };
    case "group_key":
      return {
        target: id,
        targetId: "group key",
        href: linkFor(role, "groups", opsPaths.virtualGroup(id)),
      };
    case "operator":
      return {
        target: operatorNameOf(cards, names, id),
        targetId: id,
        href: linkFor(role, "operators", opsPaths.operators),
      };
    case "report":
      return {
        target: `Report ${id}`,
        targetId: "report",
        href: linkFor(role, "reports", opsPaths.report(id)),
      };
    case "appeal":
      return {
        target: `Appeal ${id}`,
        targetId: "appeal",
        href: linkFor(role, "appeals", opsPaths.appeal(id)),
      };
    case "auto_group_template": {
      const { name, version } = versionTarget(id);
      return {
        target: `${name === "outcome" ? "Outcome" : "Asset"} template v${version}`,
        targetId: `template ${name}`,
        href: linkFor(role, "templates", opsPaths.templates),
      };
    }
    case "platform_blocked_terms":
      return {
        target: `Blocked terms v${versionTarget(id).version}`,
        targetId: id,
        href: linkFor(role, "lists", opsPaths.lists),
      };
    case "platform_link_allowlist":
      return {
        target: `Link allowlist v${versionTarget(id).version}`,
        targetId: id,
        href: linkFor(role, "lists", opsPaths.lists),
      };
    default:
      return { target: id, targetId: entry.targetKind, href: null };
  }
}

const TONE_BAD = new Set(["scam", "impersonation", "illegal"]);

export function opsAuditRow(
  entry: OpsAuditWire,
  names: OpsNamesWire,
  cards: readonly OperatorCardWire[],
  role: OperatorRole,
): AuditRowView {
  const category = typeof entry.detail["category"] === "string" ? entry.detail["category"] : null;
  const { before, after } = opsBeforeAfter(entry);
  return {
    key: `ops:${entry.auditId}`,
    source: "ops",
    createdAt: entry.createdAt,
    who: operatorNameOf(cards, names, entry.operatorId),
    via: entry.via === "persona" ? "Operator account" : "Ops console",
    action: opsActionOf(entry),
    code: entry.action,
    ...opsTargetOf(entry, names, cards, role),
    category: category === null ? null : (REASON_LABEL[category] ?? category),
    categoryTone: category !== null && TONE_BAD.has(category) ? "bad" : "muted",
    note: entry.reason ?? "No note.",
    requestId: entry.requestId,
    before: pretty(before),
    beforeEmpty: before === null,
    after: pretty(after),
  };
}

export function groupAuditRow(
  entry: OpsMergedGroupAuditWire,
  names: OpsNamesWire,
  role: OperatorRole,
): AuditRowView {
  const { by, via } = auditActorOf(entry, names);
  const { before, after } = groupBeforeAfter(entry);
  const category = entry.reason === "automod" || entry.reason === "" ? null : entry.reason;
  const where = entry.groupDeleted ? `${entry.groupName} · deleted` : entry.groupName;
  return {
    key: `group:${entry.groupId}:${entry.auditId}`,
    source: "group",
    createdAt: entry.createdAt,
    who: by,
    via,
    action: auditActionOf(entry),
    code: `group.${entry.action}`,
    target:
      entry.targetUserId === null ? where : `${handleOf(names, entry.targetUserId)} in ${where}`,
    targetId: entry.groupId,
    href: entry.groupDeleted ? null : linkFor(role, "groups", opsPaths.group(entry.groupId)),
    category: category === null ? null : (REASON_LABEL[category] ?? category),
    categoryTone: category !== null && TONE_BAD.has(category) ? "bad" : "muted",
    note: entry.detail ?? "No note.",
    requestId: "—",
    before: pretty(before),
    beforeEmpty: before === null,
    after: pretty(after),
  };
}

// ── 访问日志行 ───────────────────────────────────────────────────────────────────────────────────────

export interface AccessRowView {
  readonly kind: string;
  readonly icon: "reports" | "groups" | "appeals" | "eye";
  readonly item: string;
  readonly item2: string;
  readonly href: string | null;
  readonly about: string;
}

function reportItem2(
  about: Extract<OpsAccessWire["about"], { kind: "report" }>,
  names: OpsNamesWire,
): string {
  const group = about.targetGroupId === null ? null : groupNameOf(names, about.targetGroupId, true);
  switch (about.targetKind) {
    case "dm_message":
      return "DM message";
    case "group_message":
      return group === null ? "Group message" : `Group message · ${group}`;
    case "user":
      return group === null ? "User" : `User · ${group}`;
    case "group":
      return group === null ? "Group" : `Group · ${group}`;
  }
}

function appealItem2(
  about: Extract<OpsAccessWire["about"], { kind: "appeal" }>,
  names: OpsNamesWire,
): string {
  const title =
    APPEAL_ACTION_TITLE[about.dispositionKind as keyof typeof APPEAL_ACTION_TITLE] ??
    about.dispositionKind;
  const parts = [title];
  if (about.expiresAt !== null) parts.push(spanOf(about.dispositionAt, about.expiresAt));
  if (about.groupId !== null) parts.push(groupNameOf(names, about.groupId, true));
  return parts.join(" · ");
}

export function accessRow(
  entry: OpsAccessWire,
  names: OpsNamesWire,
  role: OperatorRole,
): AccessRowView {
  const about = entry.about;
  if (entry.resourceKind === "appeal")
    return {
      kind: "Appeal materials",
      icon: "appeals",
      item: entry.resourceId,
      item2: about?.kind === "appeal" ? appealItem2(about, names) : "",
      href: linkFor(role, "appeals", opsPaths.appeal(entry.resourceId)),
      about: about?.kind === "appeal" ? handleOf(names, about.appellantId) : "—",
    };
  if (entry.resourceKind === "report") {
    const report = about?.kind === "report" ? about : null;
    return {
      kind:
        report?.targetKind === "dm_message" ? "DM report evidence" : "Report evidence and context",
      icon: report?.targetKind === "dm_message" ? "groups" : "reports",
      item: entry.resourceId,
      item2: report === null ? "" : reportItem2(report, names),
      href: linkFor(role, "reports", opsPaths.report(entry.resourceId)),
      about:
        report === null
          ? "—"
          : report.targetKind === "group"
            ? report.groupOwnerId === null
              ? groupNameOf(names, report.targetGroupId, true)
              : `Group owned by ${handleOf(names, report.groupOwnerId)}`
            : handleOf(names, report.targetUserId),
    };
  }
  return {
    kind: "DM content",
    icon: "eye",
    item: entry.resourceId,
    item2: "",
    href: null,
    about: "—",
  };
}
