/**
 * 举报队列（照 `web-ops-reports` 稿，SIGLA-2344；PRD SIGLA-2286 §H-1，ADR-0282 §5）：
 * 状态页签 + 目标类型筛选；scam / impersonation / illegal 进 Priority 置顶，其余按 24 小时时限剩余升序。
 * 认领防重复：Claim → Claimed by you（可 Release）；别人已认领显示 Claimed by <name>，抢认领撞 409 REPORT_CLAIMED 弹 toast。
 */
import { useState } from "react";

import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { toast } from "@sigla/uikit/ui/sonner";
import { ToggleGroup, ToggleGroupItem } from "@sigla/uikit/ui/toggle-group";

import {
  opsErrorCode,
  type OpsMeWire,
  type OpsNamesWire,
  type ReportQueueItemWire,
  type ReportTargetKind,
} from "../../platform/opsApi";
import { isPriorityReason, REASON_LABEL } from "../../platform/opsLabels";
import { opsPaths } from "../../platform/opsRouter";
import { agoLabel, timeLeftLabel, timeLeftTone } from "../../platform/opsTime";
import { useNow } from "../../platform/useNow";
import { OpsEmpty } from "../../shell/OpsEmpty";
import { OpsIcon } from "../../shell/OpsIcon";
import { OpsLink } from "../../shell/OpsLink";
import { OpsLoadMore } from "../../shell/OpsLoadMore";
import { OpsPageFrame } from "../../shell/OpsPageFrame";
import { OpsTab, OpsTabs } from "../../shell/OpsTabs";
import {
  closedByLabel,
  outcomeLabel,
  reportTitleOf,
  reportWhereOf,
  TARGET_KIND_LABEL,
} from "./moderationView";
import { ReasonChip } from "./ReasonChip";
import { useReportClaim, useReportQueue, type ReportStatusTab } from "./useModeration";

const KINDS: readonly { readonly key: ReportTargetKind | "all"; readonly label: string }[] = [
  { key: "all", label: "All" },
  { key: "dm_message", label: "DM messages" },
  { key: "group_message", label: "Group messages" },
  { key: "user", label: "Users" },
  { key: "group", label: "Groups" },
];

const OPEN_COLS = "grid-cols-[112px_minmax(0,1fr)_64px_220px_112px_188px]";

export function ReportsPage({ self }: { readonly self: OpsMeWire }) {
  const [status, setStatus] = useState<ReportStatusTab>("open");
  const [kind, setKind] = useState<ReportTargetKind | "all">("all");
  const queue = useReportQueue(status);
  const openQueue = useReportQueue("open");
  const open = status === "open";
  const rows = (queue.data?.reports ?? []).filter(
    (report) => kind === "all" || report.targetKind === kind,
  );
  const priority = open ? rows.filter((report) => report.priority) : [];
  const rest = open ? rows.filter((report) => !report.priority) : rows;
  const names = queue.data?.names ?? { users: {}, groups: {}, operators: {} };
  const openCount = openQueue.data?.total;

  return (
    <OpsPageFrame operator={self} title="Reports">
      <div className="px-page-x flex shrink-0 items-center gap-4 pt-1 pb-3">
        <OpsTabs label="Report status" value={status} onValueChange={setStatus}>
          {(["open", "resolved", "dismissed"] as const).map((key) => (
            <OpsTab key={key} value={key}>
              {key === "open" ? "Open" : key === "resolved" ? "Resolved" : "Dismissed"}
              {key === "open" && openCount !== undefined && openCount > 0 && (
                <span className="text-caption text-muted-foreground font-mono">{openCount}</span>
              )}
            </OpsTab>
          ))}
        </OpsTabs>
        <span aria-hidden="true" className="bg-border h-4 w-px" />
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          spacing={1}
          aria-label="Target"
          value={kind}
          onValueChange={(value) => {
            const next = KINDS.find((item) => item.key === value);
            if (next !== undefined) setKind(next.key);
          }}
        >
          {KINDS.map((item) => (
            <ToggleGroupItem key={item.key} value={item.key}>
              {item.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <span className="flex-1" />
        <span className="text-label text-muted-foreground">
          {open ? "24-hour response target" : "Kept for 1 year after closing"}
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {queue.isPending ? (
          <p className="text-label text-muted-foreground px-page-x py-6">Loading reports…</p>
        ) : queue.isError ? (
          <p className="text-label text-destructive px-page-x py-6">
            Couldn’t load reports ({opsErrorCode(queue.error)}).
          </p>
        ) : rows.length === 0 ? (
          <OpsEmpty
            icon={<OpsIcon name={open ? "check" : "inbox"} size={20} />}
            title={
              open
                ? "No open reports"
                : status === "resolved"
                  ? "Nothing resolved yet"
                  : "Nothing dismissed yet"
            }
            body={
              open
                ? "New reports from DMs and groups show up here. Priority ones go to the top."
                : "Closed reports stay here for a year."
            }
          />
        ) : (
          <div role="table" aria-label="Reports">
            <div
              role="row"
              className={cn(
                "text-caption text-muted-foreground bg-card px-page-x min-h-row-dense sticky top-0 z-[2] grid items-center gap-x-4 shadow-[inset_0_-1px_0_var(--color-hair)]",
                OPEN_COLS,
              )}
            >
              <span role="columnheader">Reason</span>
              <span role="columnheader">Target</span>
              <span role="columnheader" className="text-right">
                Reports
              </span>
              <span role="columnheader">{open ? "Group staff" : "Outcome"}</span>
              <span role="columnheader" className="text-right">
                {open ? "Time left" : ""}
              </span>
              <span role="columnheader">{open ? "Claim" : "Closed by"}</span>
            </div>
            {priority.length > 0 && (
              <GroupLabel
                tone="priority"
                label={`Priority · ${String(priority.length)}`}
                note="Scam, impersonation and illegal. Sigla reviews these even after group staff act."
              />
            )}
            {priority.map((report) => (
              <ReportRow key={report.reportId} report={report} names={names} self={self} />
            ))}
            {open && rest.length > 0 && (
              <GroupLabel
                tone="queue"
                label={`Queue · ${String(rest.length)}`}
                note="Soonest deadline first"
              />
            )}
            {rest.map((report) => (
              <ReportRow key={report.reportId} report={report} names={names} self={self} />
            ))}
            <OpsLoadMore
              shown={queue.data.reports.length}
              total={queue.data.total}
              loading={queue.isFetchingNextPage}
              onLoadMore={() => void queue.fetchNextPage()}
            />
            <p className="text-caption text-muted-foreground px-page-x pt-3 pb-6">
              {open
                ? "Claiming stops two people handling the same report. Opening a report is recorded in the access log."
                : "Reporters only hear “handled” or “no violation”, never the action taken."}
            </p>
          </div>
        )}
      </div>
    </OpsPageFrame>
  );
}

function GroupLabel({
  tone,
  label,
  note,
}: {
  readonly tone: "priority" | "queue";
  readonly label: string;
  readonly note: string;
}) {
  return (
    <div
      role="row"
      className={cn(
        "text-caption px-page-x min-h-row-dense flex items-center gap-1.5 pt-2 font-semibold",
        tone === "priority" ? "text-destructive" : "text-muted-foreground",
      )}
    >
      <OpsIcon name={tone === "priority" ? "shield" : "clock"} size={12} strokeWidth={2} />
      <span role="rowheader">{label}</span>
      <span className="text-muted-foreground font-normal">{note}</span>
    </div>
  );
}

function ReportRow({
  report,
  names,
  self,
}: {
  readonly report: ReportQueueItemWire;
  readonly names: OpsNamesWire;
  readonly self: OpsMeWire;
}) {
  const now = useNow();
  const { claim, release } = useReportClaim();
  const open = report.status === "open";
  const title = reportTitleOf(report, names);
  const deadline = Date.parse(report.deadlineAt);
  const tone = timeLeftTone(deadline, now, 240);
  const staff = report.outcome?.source === "group_staff" ? report.outcome : null;
  const mine = report.claimedBy === self.operatorId;

  const doClaim = async () => {
    try {
      await claim.mutateAsync(report.reportId);
      toast.success("Claimed. Others see it as yours.");
    } catch (error) {
      const code = opsErrorCode(error);
      if (code === "REPORT_CLAIMED") toast.warning("Someone else claimed this report first.");
      else toast.error(`Couldn’t claim (${code}).`);
    }
  };
  const doRelease = async () => {
    try {
      await release.mutateAsync(report.reportId);
      toast.success("Released. Anyone can claim it now.");
    } catch (error) {
      toast.error(`Couldn’t release (${opsErrorCode(error)}).`);
    }
  };

  let outcome = "—";
  let outcomeSub = "";
  if (open && staff !== null) {
    outcome = `${outcomeLabel(staff)} by group staff`;
    outcomeSub = isPriorityReason(report.reason)
      ? "Priority · Sigla review required"
      : `${closedByLabel(names, staff.actorId)} · ${agoLabel(staff.createdAt, now)}`;
  } else if (!open) {
    outcome =
      report.status === "dismissed"
        ? "No violation"
        : report.outcome === null
          ? "Handled"
          : outcomeLabel(report.outcome);
    outcomeSub =
      report.outcome?.source === "group_staff"
        ? "By group staff"
        : `Reason: ${REASON_LABEL[report.reason]}`;
  }
  return (
    <div
      role="row"
      data-testid={`report-row-${report.reportId}`}
      className={cn(
        "px-page-x hover:bg-fill-3 grid min-h-14 items-center gap-x-4 py-2 shadow-[inset_0_-1px_0_var(--color-hair)]",
        OPEN_COLS,
      )}
    >
      <span role="cell">
        <ReasonChip reason={report.reason} />
      </span>
      <span role="cell" className="flex min-w-0 flex-col gap-0.5">
        <OpsLink
          href={opsPaths.report(report.reportId)}
          className="text-body truncate hover:underline"
          title={title}
        >
          {title}
        </OpsLink>
        <span className="text-caption text-muted-foreground truncate">
          {TARGET_KIND_LABEL[report.targetKind]} · {reportWhereOf(report, names)}
        </span>
      </span>
      <span role="cell" className="text-body text-right font-mono">
        {report.reporterCount}
      </span>
      <span role="cell" className="flex min-w-0 flex-col gap-0.5">
        <span
          className={cn("text-label truncate", outcome === "—" ? "text-text-3" : "text-foreground")}
          title={outcome}
        >
          {outcome}
        </span>
        {outcomeSub !== "" && (
          <span
            className={cn("text-caption truncate", open ? "text-warning" : "text-muted-foreground")}
          >
            {outcomeSub}
          </span>
        )}
      </span>
      <span
        role="cell"
        className={cn(
          "text-label text-right font-mono",
          tone === "overdue"
            ? "text-destructive"
            : tone === "soon"
              ? "text-warning"
              : "text-foreground",
        )}
      >
        {open ? timeLeftLabel(deadline, now) : ""}
      </span>
      <span role="cell" className="flex min-w-0 items-center gap-1.5">
        {open && report.claimedBy === null && (
          <Button
            type="button"
            variant="outline"
            size="small"
            loading={claim.isPending}
            onClick={() => void doClaim()}
          >
            Claim
          </Button>
        )}
        {open && mine && (
          <>
            <span className="text-label font-medium">Claimed by you</span>
            <Button
              type="button"
              variant="ghost"
              size="small"
              loading={release.isPending}
              onClick={() => void doRelease()}
            >
              Release
            </Button>
          </>
        )}
        {open && report.claimedBy !== null && !mine && (
          <span className="text-label text-muted-foreground inline-flex min-w-0 items-center gap-1">
            <OpsIcon name="lock" size={12} strokeWidth={2} className="shrink-0" />
            <span className="truncate">Claimed by {closedByLabel(names, report.claimedBy)}</span>
          </span>
        )}
        {!open && (
          <span className="text-label text-muted-foreground truncate">
            {closedByLabel(names, report.resolvedBy)}
            {report.resolvedAt !== null && ` · ${agoLabel(report.resolvedAt, now)}`}
          </span>
        )}
      </span>
    </div>
  );
}
