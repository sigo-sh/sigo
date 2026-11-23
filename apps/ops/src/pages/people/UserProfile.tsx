/** 用户详情左栏（照 `web-ops-users` 稿，SIGLA-2345）：资料卡（含运营账号标注）+ 三个记录页签。 */
import { useState, type ReactNode } from "react";

import { cn } from "@sigla/uikit";

import {
  OPERATOR_ROLE_LABEL,
  type OpsUserDetailWire,
  type OpsUserReportWire,
} from "../../platform/opsApi";
import { avatarClassOf, initialsOf } from "../../platform/opsAvatar";
import {
  actorNameOf,
  groupNameOf,
  handleOf,
  REASON_LABEL,
  reasonTone,
} from "../../platform/opsLabels";
import { opsPaths } from "../../platform/opsRouter";
import { agoLabel, fullDate, shortDate } from "../../platform/opsTime";
import { useNow } from "../../platform/useNow";
import { OpsIcon } from "../../shell/OpsIcon";
import { OpsLink } from "../../shell/OpsLink";
import { OpsTab, OpsTabs } from "../../shell/OpsTabs";
import { dispositionStatusOf, dispositionTitleOf, type Tone } from "./peopleView";

const TRUST_LABEL = {
  verified: "Verified · has traded on Hyperliquid",
  standard: "Standard · no Hyperliquid trades yet",
  new: "New · joined less than 7 days ago",
} as const;

function Fact({
  label,
  mono,
  children,
}: {
  readonly label: string;
  readonly mono?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <>
      <dt className="text-label text-muted-foreground">{label}</dt>
      <dd className={cn("text-label m-0 min-w-0 [overflow-wrap:anywhere]", mono && "font-mono")}>
        {children}
      </dd>
    </>
  );
}

export function UserProfileCard({ detail }: { readonly detail: OpsUserDetailWire }) {
  const nowMs = useNow();
  const { user, operator, facts } = detail;
  const name = user.displayName ?? (user.username === null ? "No name" : `@${user.username}`);
  return (
    <section
      aria-labelledby="ops-user-name"
      className="rounded-container p-panel-p flex flex-col gap-3.5 shadow-[inset_0_0_0_1px_var(--color-hair)]"
    >
      {operator !== null && (
        <div
          role="note"
          className="bg-info/8 rounded-control flex gap-2 px-3 py-2.5 shadow-[inset_0_0_0_1px_color-mix(in_oklch,var(--color-info)_24%,transparent)]"
        >
          <OpsIcon
            name="shieldCheck"
            size={14}
            strokeWidth={2}
            className="text-info mt-0.5 shrink-0"
          />
          <span className="flex flex-col gap-0.5">
            <span className="text-label font-semibold">
              Operator account · {operator.displayName} ({OPERATOR_ROLE_LABEL[operator.role]})
            </span>
            <span className="text-caption">
              Posts with an operator badge in groups and DMs. Its group actions are logged under{" "}
              {operator.displayName}. To take its operator powers away, an access admin disables{" "}
              {operator.displayName} on Operators.
            </span>
          </span>
        </div>
      )}
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className={cn(
            "text-body text-on-fill flex size-10 shrink-0 items-center justify-center rounded-full font-semibold",
            avatarClassOf(user.userId),
          )}
        >
          {initialsOf(name)}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center gap-2">
            <h2 id="ops-user-name" className="text-title m-0 font-semibold">
              {name}
            </h2>
            {operator !== null && (
              <span className="text-caption bg-info/14 text-info rounded-full px-2 py-px font-medium">
                Operator
              </span>
            )}
          </span>
          <span className="text-label text-muted-foreground">
            {user.username === null ? "No username" : `@${user.username}`}
          </span>
        </span>
      </div>
      <dl className="m-0 grid grid-cols-[140px_minmax(0,1fr)] gap-x-4 gap-y-2">
        <Fact label="User ID" mono>
          {user.userId}
        </Fact>
        <Fact label="Wallet address" mono>
          {user.walletAddress}
        </Fact>
        <Fact label="Joined Sigla">
          {fullDate(user.createdAt)} · {agoLabel(user.createdAt, nowMs)}
        </Fact>
        {user.deactivatedAt !== null && (
          <Fact label="Deactivated">{fullDate(user.deactivatedAt)}</Fact>
        )}
        <Fact label="Trust tier">
          {operator !== null
            ? "Not shown for operator accounts"
            : facts.trustTier === null
              ? "Unknown · Hyperliquid didn’t answer"
              : TRUST_LABEL[facts.trustTier]}
        </Fact>
        <Fact label="Groups">
          {facts.groupsJoined} joined · owns {facts.groupsOwned}
        </Fact>
        <Fact label="Community rules">
          {facts.communityTermsAcceptedAt === null
            ? "Not accepted yet"
            : `Community rules v${String(facts.communityTermsVersion ?? 1)} accepted ${shortDate(facts.communityTermsAcceptedAt)}`}
        </Fact>
      </dl>
    </section>
  );
}

type HistoryTab = "actions" | "reported" | "filed";

interface HistoryRow {
  readonly key: string;
  readonly title: string;
  readonly where: string;
  readonly href?: string | undefined;
  readonly by: string;
  readonly byNote: string;
  readonly reason: string;
  readonly status: string;
  readonly statusTone: Tone;
  readonly when: string;
}

const HEADS: Record<HistoryTab, readonly string[]> = {
  actions: ["Action", "By", "Reason", "Status", "When"],
  reported: ["Target", "Reports", "Reason", "Status", "When"],
  filed: ["Target", "Reported user", "Reason", "Outcome", "When"],
};

const FOOT: Record<HistoryTab, string> = {
  actions:
    "Group staff actions in self-built groups show here too. Appeals open from the Appeals queue.",
  reported: "Open a report to see its evidence. Opening one is recorded in the access log.",
  filed: "Reporters only hear “handled” or “no violation”. Limit: 20 reports a day.",
};

const TARGET_LABEL: Record<string, string> = {
  dm_message: "DM message",
  group_message: "Group message",
  user: "User",
  group: "Group",
};

const TONE_TEXT: Record<Tone, string> = {
  muted: "text-foreground",
  warn: "text-warning",
  bad: "text-destructive",
  ok: "text-success",
};

function whereOf(detail: OpsUserDetailWire, report: OpsUserReportWire): string {
  if (report.targetKind === "dm_message") return "Direct message";
  if (report.targetGroupId !== null) return groupNameOf(detail.names, report.targetGroupId, true);
  return "Everywhere on Sigla";
}

function reportStatusOf(status: OpsUserReportWire["status"]): {
  label: string;
  tone: Tone;
} {
  if (status === "open") return { label: "Open", tone: "warn" };
  return status === "resolved"
    ? { label: "Resolved", tone: "muted" }
    : { label: "No violation", tone: "muted" };
}

function actionRows(detail: OpsUserDetailWire, nowMs: number): HistoryRow[] {
  return detail.dispositions.map((disposition) => {
    const status = dispositionStatusOf(disposition, nowMs);
    const byNote =
      disposition.source === "operator"
        ? `Ops console${disposition.reportId === null ? "" : " · from a report"}`
        : disposition.source === "system"
          ? "System"
          : `Group ${disposition.actorRole ?? "staff"}`;
    return {
      key: disposition.dispositionId,
      title: dispositionTitleOf(disposition),
      where:
        disposition.kind === "social_suspend"
          ? "Everywhere on Sigla"
          : disposition.targetGroupId === null
            ? "Direct message"
            : groupNameOf(detail.names, disposition.targetGroupId, true),
      by: actorNameOf(detail.names, disposition.actorId),
      byNote,
      reason: disposition.reason,
      status: status.label,
      statusTone: status.tone,
      when: shortDate(disposition.createdAt),
    };
  });
}

/** 被举报：同一目标（同一条消息 / 同一个人 / 同一个群）的多条举报合成一行，点进最新那条。 */
function reportedRows(detail: OpsUserDetailWire): HistoryRow[] {
  const groups = new Map<string, OpsUserReportWire[]>();
  for (const report of detail.reported) {
    const key = `${report.targetKind}:${report.targetMessageId ?? report.targetGroupId ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), report]);
  }
  return [...groups.entries()].map(([key, reports]) => {
    const [latest] = reports;
    const open = reports.some((report) => report.status === "open");
    const status = open ? reportStatusOf("open") : reportStatusOf(latest?.status ?? "resolved");
    return {
      key,
      title: TARGET_LABEL[latest?.targetKind ?? ""] ?? "Report",
      where: latest === undefined ? "—" : whereOf(detail, latest),
      href: latest === undefined ? undefined : opsPaths.report(latest.reportId),
      by: reports.length === 1 ? "1 report" : `${String(reports.length)} reports`,
      byNote: "",
      reason: latest?.reason ?? "other",
      status: status.label,
      statusTone: status.tone,
      when: latest === undefined ? "—" : shortDate(latest.createdAt),
    };
  });
}

function filedRows(detail: OpsUserDetailWire): HistoryRow[] {
  return detail.filed.map((report) => ({
    key: report.reportId,
    title: TARGET_LABEL[report.targetKind] ?? "Report",
    where: whereOf(detail, report),
    by: handleOf(detail.names, report.targetUserId),
    byNote: "",
    reason: report.reason,
    status:
      report.status === "open" ? "Open" : report.status === "resolved" ? "Handled" : "No violation",
    statusTone: report.status === "resolved" ? "ok" : report.status === "open" ? "warn" : "muted",
    when: shortDate(report.createdAt),
  }));
}

export function UserHistory({ detail }: { readonly detail: OpsUserDetailWire }) {
  const nowMs = useNow();
  const [tab, setTab] = useState<HistoryTab>("actions");
  const tables: Record<HistoryTab, { label: string; rows: HistoryRow[] }> = {
    actions: { label: "Actions taken", rows: actionRows(detail, nowMs) },
    reported: { label: "Reported", rows: reportedRows(detail) },
    filed: { label: "Reports filed", rows: filedRows(detail) },
  };
  const { label, rows } = tables[tab];
  return (
    <section aria-label="History" className="flex flex-col gap-2.5">
      <OpsTabs label="History" value={tab} onValueChange={setTab}>
        {(Object.keys(tables) as HistoryTab[]).map((key) => (
          <OpsTab key={key} value={key}>
            {tables[key].label}
            <span className="text-caption text-muted-foreground font-mono">
              {tables[key].rows.length}
            </span>
          </OpsTab>
        ))}
      </OpsTabs>
      <div
        role="table"
        aria-label={label}
        className="rounded-container flex shrink-0 flex-col overflow-hidden shadow-[inset_0_0_0_1px_var(--color-hair)]"
      >
        <div
          role="row"
          className="text-caption text-muted-foreground px-panel-p grid min-h-(--row-dense) grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_120px_96px_64px] items-center gap-x-4 shadow-[inset_0_-1px_0_var(--color-hair)]"
        >
          {HEADS[tab].map((head) => (
            <span key={head} role="columnheader">
              {head}
            </span>
          ))}
        </div>
        {rows.length === 0 ? (
          <div role="row" className="text-label text-muted-foreground px-panel-p py-4">
            <span role="cell">Nothing here yet.</span>
          </div>
        ) : (
          rows.map((row) => (
            <div
              key={row.key}
              role="row"
              className="px-panel-p grid min-h-[52px] grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_120px_96px_64px] items-center gap-x-4 py-2 shadow-[inset_0_-1px_0_var(--color-hair)] last:shadow-none"
            >
              <span role="cell" className="flex min-w-0 flex-col gap-0.5">
                {row.href === undefined ? (
                  <span className="text-body truncate font-medium">{row.title}</span>
                ) : (
                  <OpsLink
                    href={row.href}
                    className="text-body truncate font-medium hover:underline"
                  >
                    {row.title}
                  </OpsLink>
                )}
                <span className="text-caption text-muted-foreground truncate">{row.where}</span>
              </span>
              <span role="cell" className="flex min-w-0 flex-col gap-0.5">
                <span className="text-label truncate">{row.by}</span>
                {row.byNote !== "" && (
                  <span className="text-caption text-muted-foreground truncate">{row.byNote}</span>
                )}
              </span>
              <span role="cell" className="text-caption">
                <span
                  className={cn(
                    "rounded-full px-2 py-px font-medium whitespace-nowrap",
                    reasonTone(row.reason) === "bad"
                      ? "bg-destructive/14 text-destructive"
                      : "bg-fill-2 text-muted-foreground",
                  )}
                >
                  {REASON_LABEL[row.reason] ?? row.reason}
                </span>
              </span>
              <span
                role="cell"
                className={cn("text-label whitespace-nowrap", TONE_TEXT[row.statusTone])}
              >
                {row.status}
              </span>
              <span role="cell" className="text-label text-muted-foreground whitespace-nowrap">
                {row.when}
              </span>
            </div>
          ))
        )}
      </div>
      <span className="text-caption text-muted-foreground">{FOOT[tab]}</span>
    </section>
  );
}
