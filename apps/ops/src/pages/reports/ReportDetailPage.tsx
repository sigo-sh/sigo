/**
 * 举报详情（照 `web-ops-report` 稿，SIGLA-2344；PRD SIGLA-2286 §H-2，ADR-0282 §4 §5，ADR-0283 §5 §7）：
 * 左 = 证据快照（举报那一刻冻结：正文、卡片、图片证据副本）+ 前后 5 条上下文 + 举报原话；用户 / 群目标给资料快照。
 * 右 = 状态 / 时限 / 原因分布 / 认领 / 处置。打开本页即由服务端写访问日志，页顶告知。
 * 处置口径：没认领的执行时自动认领；别人已认领的处置按钮禁用；执行任何动作都会关单。
 */
import { useState, type ReactNode } from "react";

import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { toast } from "@sigla/uikit/ui/sonner";

import {
  opsErrorCode,
  type OpsMeWire,
  type ReportDetailWire,
  type ReportReason,
} from "../../platform/opsApi";
import { groupNameOf, handleOf, isPriorityReason, REASON_LABEL } from "../../platform/opsLabels";
import { roleAtLeast, suspendLimitText } from "../../platform/opsRoles";
import { opsPaths } from "../../platform/opsRouter";
import { stampUtc, timeLeftLabel } from "../../platform/opsTime";
import { useNow } from "../../platform/useNow";
import { OpsIcon } from "../../shell/OpsIcon";
import { OpsLink } from "../../shell/OpsLink";
import { OpsPageFrame } from "../../shell/OpsPageFrame";
import { Fact, InfoNote } from "./detailParts";
import { closedByLabel, outcomeLabel, reportTitleOf } from "./moderationView";
import {
  ReportActionDialog,
  type ReportActionSubmit,
  type ReportDialogKind,
} from "./ReportActionDialog";
import { ReportEvidenceColumn } from "./ReportEvidenceColumn";
import { useReportActions, useReportDetail } from "./useModeration";

const TITLE = {
  group_message: "Group message report",
  dm_message: "DM message report",
  user: "User report",
  group: "Group report",
} as const;

const DONE: Record<ReportDialogKind, string> = {
  message_remove: "Message removed. Report resolved.",
  message_hold: "Message held. Report resolved.",
  message_release: "Message restored. Report resolved.",
  member_timeout: "Timed out. Report resolved.",
  member_kick: "Removed from the group. Report resolved.",
  member_ban: "Banned from the group. Report resolved.",
  social_suspend: "Social access suspended. Report resolved.",
  dismiss: "Closed with no violation.",
};

export function ReportDetailPage({
  reportId,
  self,
}: {
  readonly reportId: string;
  readonly self: OpsMeWire;
}) {
  const detail = useReportDetail(reportId);
  const back = { href: opsPaths.reports, label: "Back to reports" };
  if (detail.isPending)
    return (
      <OpsPageFrame operator={self} title="Report" back={back}>
        <p className="text-label text-muted-foreground px-page-x py-6">Loading report…</p>
      </OpsPageFrame>
    );
  if (detail.isError)
    return (
      <OpsPageFrame operator={self} title="Report" back={back}>
        <p className="text-label text-destructive px-page-x py-6">
          Couldn’t open this report ({opsErrorCode(detail.error)}).
        </p>
      </OpsPageFrame>
    );
  return <ReportDetail data={detail.data} self={self} />;
}

function ReportDetail({
  data,
  self,
}: {
  readonly data: ReportDetailWire;
  readonly self: OpsMeWire;
}) {
  const now = useNow();
  const { report, context, stats, names } = data;
  const actions = useReportActions(report.reportId);
  const [dialog, setDialog] = useState<ReportDialogKind | null>(null);
  const lead = roleAtLeast(self.role, "lead");
  const isDm = report.targetKind === "dm_message";
  const isMessage = isDm || report.targetKind === "group_message";
  const open = report.status === "open";
  const mine = report.claimedBy === self.operatorId;
  const other = open && report.claimedBy !== null && report.claimedBy !== undefined && !mine;
  const actionsOff = other || !open;
  const author = report.evidence?.senderId ?? report.targetUserId;
  const authorHandle = handleOf(names, author);
  const target = context.find((message) => message.id === report.targetMessageId);
  const messageState = target?.moderation ?? "visible";
  const groupName = groupNameOf(names, report.targetGroupId);
  const totalReports = Object.values(stats.reasonCounts).reduce((sum, n) => sum + (n ?? 0), 0);

  const claim = async () => {
    try {
      await actions.claim.mutateAsync();
      toast.success("Claimed. Others see it as yours.");
    } catch (error) {
      const code = opsErrorCode(error);
      toast[code === "REPORT_CLAIMED" ? "warning" : "error"](
        code === "REPORT_CLAIMED"
          ? "Someone else claimed this report first."
          : `Couldn’t claim (${code}).`,
      );
    }
  };
  const release = async () => {
    try {
      await actions.release.mutateAsync();
      toast.success("Released. Anyone can claim it now.");
    } catch (error) {
      toast.error(`Couldn’t release (${opsErrorCode(error)}).`);
    }
  };
  const submit = async (kind: ReportDialogKind, input: ReportActionSubmit) => {
    try {
      if (kind === "dismiss") await actions.dismiss.mutateAsync(input.note);
      else
        await actions.act.mutateAsync({
          action: kind,
          reason: input.reason,
          note: input.note,
          ...(kind === "member_timeout" || kind === "social_suspend"
            ? { durationSeconds: input.durationSeconds }
            : {}),
        });
      setDialog(null);
      toast.success(DONE[kind]);
    } catch (error) {
      const code = opsErrorCode(error);
      setDialog(null);
      if (code === "REPORT_CLAIMED") toast.warning("Someone else claimed this report first.");
      else toast.error(`Couldn’t do that (${code}).`);
    }
  };

  const topReason = (Object.entries(stats.reasonCounts) as [ReportReason, number][]).sort(
    (a, b) => b[1] - a[1],
  )[0]?.[0];

  const targetLine = isMessage
    ? `${authorHandle}: ${report.evidence?.body ?? reportTitleOf(report, names)}`
    : report.targetKind === "group"
      ? groupName
      : authorHandle;
  const dialogTarget =
    dialog === "member_timeout" || dialog === "member_kick" || dialog === "member_ban"
      ? `${authorHandle} in ${groupName}`
      : dialog === "social_suspend"
        ? authorHandle
        : targetLine;

  return (
    <OpsPageFrame
      operator={self}
      title={TITLE[report.targetKind]}
      subtitle={`Report ${report.reportId} · first reported ${stampUtc(report.createdAt)}`}
      back={{ href: opsPaths.reports, label: "Back to reports" }}
    >
      <InfoNote>
        Opening this report was recorded in the access log under your name. Only who opened it and
        when is kept, not what you saw.
      </InfoNote>
      <div className="border-hair flex min-h-0 flex-1 border-t">
        <ReportEvidenceColumn data={data} />

        <aside
          aria-label="Report status and actions"
          className="border-hair px-page-x flex w-[340px] shrink-0 flex-col gap-4 overflow-y-auto border-l pt-5 pb-8 pl-5"
        >
          <dl className="m-0 grid grid-cols-[104px_1fr] gap-x-3 gap-y-2">
            <Fact label="Status" strong>
              {open ? "Open" : report.status === "dismissed" ? "Dismissed" : "Resolved"}
            </Fact>
            <Fact label="Time left">
              {open
                ? `${timeLeftLabel(Date.parse(report.createdAt) + 86_400_000, now)} of 24h`
                : "—"}
            </Fact>
            {isMessage && (
              <Fact
                label="Message"
                tone={
                  messageState === "held"
                    ? "warning"
                    : messageState === "removed"
                      ? "destructive"
                      : undefined
                }
              >
                {messageState === "held"
                  ? "Held for review"
                  : messageState === "removed"
                    ? "Removed"
                    : "Visible"}
              </Fact>
            )}
            <Fact label="Where">
              {isDm
                ? `DM · ${authorHandle} → ${handleOf(names, report.reporterId)}`
                : report.targetGroupId === null
                  ? "—"
                  : `${groupName} · ${names.groups[report.targetGroupId]?.origin === "user" ? "self-built" : "auto group"}`}
            </Fact>
            <Fact label="Reports">{`${String(stats.reporterCount)} ${stats.reporterCount === 1 ? "reporter" : "reporters"}`}</Fact>
          </dl>

          <div className="flex flex-col gap-2">
            <span className="text-label font-semibold">Reasons</span>
            {(Object.entries(stats.reasonCounts) as [ReportReason, number][])
              .sort((a, b) => b[1] - a[1])
              .map(([reason, count]) => (
                <div key={reason} className="grid grid-cols-[96px_1fr_24px] items-center gap-x-2">
                  <span className="text-label text-muted-foreground">{REASON_LABEL[reason]}</span>
                  <span aria-hidden="true" className="bg-fill-2 h-1.5 overflow-hidden rounded-full">
                    <span
                      className={cn(
                        "block h-full rounded-full",
                        isPriorityReason(reason) ? "bg-destructive" : "bg-muted-foreground",
                      )}
                      style={{
                        width: `${String(Math.round((count / Math.max(1, totalReports)) * 100))}%`,
                      }}
                    />
                  </span>
                  <span className="text-label text-right font-mono">{count}</span>
                </div>
              ))}
          </div>

          {report.groupHandledStatus != null && (
            <div
              role="note"
              className="rounded-container bg-warning/10 flex gap-2 px-3 py-2.5 shadow-[inset_0_0_0_1px_color-mix(in_oklch,var(--color-warning)_28%,transparent)]"
            >
              <OpsIcon
                name="shield"
                size={14}
                strokeWidth={2}
                className="text-warning mt-0.5 shrink-0"
              />
              <span className="flex flex-col gap-0.5">
                <span className="text-label font-semibold">Group staff already acted</span>
                <span className="text-caption">
                  {handleOf(names, report.groupHandledBy ?? null)}{" "}
                  {report.groupHandledStatus === "dismissed"
                    ? "found no violation"
                    : "handled this report"}
                  . {REASON_LABEL[report.reason]} reports still need a Sigla review before the
                  report closes.
                </span>
              </span>
            </div>
          )}

          {open && (
            <div
              className="rounded-container bg-fill-3 flex items-center gap-2 px-3 py-2.5"
              data-testid="report-claim"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-label font-semibold">
                  {mine
                    ? "Claimed by you"
                    : other
                      ? `Claimed by ${closedByLabel(names, report.claimedBy ?? null)}`
                      : "Not claimed"}
                </span>
                <span className="text-caption text-muted-foreground">
                  {mine
                    ? "Others see it as yours until you act or release it."
                    : other
                      ? "Actions are off until they act or release it."
                      : "Claim it so nobody else handles it at the same time."}
                </span>
              </span>
              {report.claimedBy == null && (
                <Button
                  type="button"
                  variant="outline"
                  size="small"
                  loading={actions.claim.isPending}
                  onClick={() => void claim()}
                >
                  Claim
                </Button>
              )}
              {mine && (
                <Button
                  type="button"
                  variant="ghost"
                  size="small"
                  loading={actions.release.isPending}
                  onClick={() => void release()}
                >
                  Release
                </Button>
              )}
            </div>
          )}

          {!open && (
            <div
              role="status"
              className="rounded-container flex gap-2 px-3 py-2.5 shadow-[inset_0_0_0_1px_var(--color-hair)]"
            >
              <OpsIcon
                name="check"
                size={14}
                strokeWidth={2}
                className="text-success mt-0.5 shrink-0"
              />
              <span className="flex flex-col gap-0.5">
                <span className="text-label font-semibold">
                  {report.status === "dismissed" ? "Closed with no violation" : "Report resolved"}
                </span>
                <span className="text-caption text-muted-foreground">
                  {data.outcome !== null && report.status === "resolved"
                    ? `${outcomeLabel(data.outcome)}. `
                    : ""}
                  By {closedByLabel(names, report.resolvedBy)}. The action and the note are in the
                  audit log.
                </span>
              </span>
            </div>
          )}

          {open && (
            <div className="flex flex-col gap-3.5">
              {isMessage && (
                <ActionGroup
                  label="Message"
                  note={
                    isDm
                      ? "Removing leaves “Message removed” for both people in the DM."
                      : undefined
                  }
                >
                  {messageState !== "removed" && (
                    <ActionButton disabled={actionsOff} onClick={() => setDialog("message_remove")}>
                      Remove message
                    </ActionButton>
                  )}
                  {messageState === "visible" && (
                    <ActionButton disabled={actionsOff} onClick={() => setDialog("message_hold")}>
                      Mark for review
                    </ActionButton>
                  )}
                  {messageState !== "visible" && (
                    <ActionButton
                      disabled={actionsOff}
                      onClick={() => setDialog("message_release")}
                    >
                      Restore message
                    </ActionButton>
                  )}
                </ActionGroup>
              )}
              {!isDm && report.targetKind !== "group" && (
                <ActionGroup
                  label={report.targetKind === "user" ? `In ${groupName}` : "In this group"}
                >
                  <ActionButton disabled={actionsOff} onClick={() => setDialog("member_timeout")}>
                    Timeout…
                  </ActionButton>
                  <ActionButton disabled={actionsOff} onClick={() => setDialog("member_kick")}>
                    Remove from group…
                  </ActionButton>
                  <ActionButton
                    disabled={actionsOff}
                    danger
                    onClick={() => setDialog("member_ban")}
                  >
                    Ban from group…
                  </ActionButton>
                </ActionGroup>
              )}
              {report.targetKind !== "group" && (
                <ActionGroup
                  label="Everywhere on Sigla"
                  note={lead ? undefined : suspendLimitText(self.role, "you")}
                >
                  <ActionButton
                    disabled={actionsOff}
                    danger
                    onClick={() => setDialog("social_suspend")}
                  >
                    Suspend social access…
                  </ActionButton>
                </ActionGroup>
              )}
              {report.targetKind === "group" && (
                <ActionGroup
                  label="Group"
                  note={
                    lead
                      ? "Labels and takedowns are on the group page. Come back to close this report."
                      : "Labels and takedowns are done by a lead from the group page."
                  }
                >
                  {lead && (
                    <OpsLink
                      href={opsPaths.groups}
                      className="text-label rounded-control hover:bg-fill flex h-[26px] items-center justify-center gap-1.5 font-medium shadow-[inset_0_0_0_1px_var(--color-border)]"
                    >
                      Open group to label or take down
                      <OpsIcon name="forward" size={14} strokeWidth={2} />
                    </OpsLink>
                  )}
                </ActionGroup>
              )}
              <div className="border-hair flex flex-col gap-1.5 border-t pt-3">
                <Button
                  type="button"
                  variant="secondary"
                  size="small"
                  className="w-full"
                  disabled={actionsOff}
                  onClick={() => setDialog("dismiss")}
                >
                  No violation
                </Button>
                <span className="text-caption text-muted-foreground">
                  Any action closes the report. Reporters only hear “handled” or “no violation”.
                </span>
              </div>
            </div>
          )}
        </aside>
      </div>

      {dialog !== null && (
        <ReportActionDialog
          kind={dialog}
          actor={authorHandle}
          target={dialogTarget}
          isDm={isDm}
          role={self.role}
          defaultReason={topReason ?? report.reason}
          pending={actions.act.isPending || actions.dismiss.isPending}
          onCancel={() => setDialog(null)}
          onConfirm={(input) => void submit(dialog, input)}
        />
      )}
    </OpsPageFrame>
  );
}

function ActionGroup({
  label,
  note,
  children,
}: {
  readonly label: string;
  readonly note?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-caption text-muted-foreground font-medium">{label}</span>
      <div className="flex flex-col gap-1.5">{children}</div>
      {note !== undefined && <span className="text-caption text-muted-foreground">{note}</span>}
    </div>
  );
}

function ActionButton({
  disabled,
  danger,
  onClick,
  children,
}: {
  readonly disabled: boolean;
  readonly danger?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="small"
      disabled={disabled}
      onClick={onClick}
      className={cn("w-full", danger && "text-destructive")}
    >
      {children}
    </Button>
  );
}
