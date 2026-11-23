/**
 * 申诉详情（照 `web-ops-appeal` 稿，SIGLA-2344；PRD SIGLA-2286 §H-3，ADR-0282 §5，ADR-0283 §5 §7）：
 * 左 = 申诉理由 + 原处置（谁 / 经哪个面 / 原因 / 期限 / 处置人备注）+ 被处置消息快照。右 = 时限 + 「接受后会发生什么」+ 决定。
 * 原处置人从直链打开 = 只读（服务端 409 APPEAL_REVIEWER_CONFLICT，不给决定按钮）。决定要写必填备注。打开即写访问日志。
 */
import { useState } from "react";

import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { toast } from "@sigla/uikit/ui/sonner";

import { opsErrorCode, type DispositionWire, type OpsMeWire } from "../../platform/opsApi";
import {
  actorNameOf,
  APPEAL_ACTION_TITLE,
  displayNameOf,
  handleOf,
  REASON_LABEL,
} from "../../platform/opsLabels";
import { opsPaths } from "../../platform/opsRouter";
import { agoLabel, stampUtc, timeLeftLabel } from "../../platform/opsTime";
import { useNow } from "../../platform/useNow";
import { useRequiredNote } from "../../platform/useRequiredNote";
import { OpsIcon } from "../../shell/OpsIcon";
import { OpsLink } from "../../shell/OpsLink";
import { OpsNoteField } from "../../shell/OpsNoteField";
import { OpsPageFrame } from "../../shell/OpsPageFrame";
import { Avatar, Fact, InfoNote, Section } from "./detailParts";
import {
  appealEffectsOf,
  appealWhereOf,
  dispositionDurationLabel,
  dispositionThroughLabel,
  outcomeLabel,
} from "./moderationView";
import { useAppealDecision, useAppealDetail } from "./useModeration";

export function AppealDetailPage({
  appealId,
  self,
}: {
  readonly appealId: string;
  readonly self: OpsMeWire;
}) {
  const detail = useAppealDetail(appealId);
  const back = { href: opsPaths.appeals, label: "Back to appeals" };
  if (detail.isPending)
    return (
      <OpsPageFrame operator={self} title="Appeal" back={back}>
        <p className="text-label text-muted-foreground px-page-x py-6">Loading appeal…</p>
      </OpsPageFrame>
    );
  if (detail.isError || detail.data.disposition === null)
    return (
      <OpsPageFrame operator={self} title="Appeal" back={back}>
        <p className="text-label text-destructive px-page-x py-6">
          Couldn’t open this appeal (
          {detail.isError ? opsErrorCode(detail.error) : "DISPOSITION_NOT_FOUND"}).
        </p>
      </OpsPageFrame>
    );
  return (
    <AppealDetail data={{ ...detail.data, disposition: detail.data.disposition }} self={self} />
  );
}

function snapshotBodyOf(disposition: DispositionWire): string | null {
  if (disposition.evidenceJson === null) return null;
  try {
    const parsed: unknown = JSON.parse(disposition.evidenceJson);
    return typeof parsed === "object" &&
      parsed !== null &&
      "body" in parsed &&
      typeof parsed.body === "string"
      ? parsed.body
      : null;
  } catch {
    return null;
  }
}

function AppealDetail({
  data,
  self,
}: {
  readonly data: NonNullable<ReturnType<typeof useAppealDetail>["data"]> & {
    readonly disposition: DispositionWire;
  };
  readonly self: OpsMeWire;
}) {
  const now = useNow();
  const { appeal, disposition, names } = data;
  const decision = useAppealDecision(appeal.appealId);
  const [dialog, setDialog] = useState<"accepted" | "rejected" | null>(null);
  const note = useRequiredNote();
  const conflict = appeal.originalActorId === self.operatorId;
  const decided = appeal.status !== "open";
  const { effects, accept } = appealEffectsOf(disposition.kind);
  const snapshot = snapshotBodyOf(disposition);
  const who = handleOf(names, appeal.appellantId);
  const actor = actorNameOf(names, appeal.originalActorId);

  const confirm = async () => {
    if (dialog === null) return;
    const reason = note.take();
    if (reason === null) return;
    try {
      const result = await decision.mutateAsync({ decision: dialog, reason });
      setDialog(null);
      toast.success(
        dialog === "rejected"
          ? "Appeal rejected. The action stays."
          : result.revoked
            ? "Appeal accepted. The action was undone."
            : "Appeal accepted and marked as a false positive.",
      );
    } catch (error) {
      setDialog(null);
      const code = opsErrorCode(error);
      toast.error(
        code === "APPEAL_REVIEWER_CONFLICT"
          ? "You made the original decision, so someone else has to review it."
          : `Couldn’t decide (${code}).`,
      );
    }
  };
  const ask = (next: "accepted" | "rejected") => {
    note.setNote("");
    setDialog(next);
  };

  return (
    <OpsPageFrame
      operator={self}
      title={`Appeal · ${APPEAL_ACTION_TITLE[disposition.kind]}`}
      subtitle={`Appeal ${appeal.appealId} · submitted ${agoLabel(appeal.createdAt, now)}`}
      back={{ href: opsPaths.appeals, label: "Back to appeals" }}
    >
      <InfoNote>Opening this appeal was recorded in the access log under your name.</InfoNote>
      <div className="border-hair flex min-h-0 flex-1 border-t">
        <div className="px-page-x gap-section-gap flex min-w-0 flex-1 flex-col overflow-y-auto pt-5 pb-8">
          <Section title="Why they’re appealing" note="The only appeal allowed for this action">
            <div className="rounded-container p-panel-p flex gap-2.5 shadow-[inset_0_0_0_1px_var(--color-hair)]">
              <Avatar label={displayNameOf(names, appeal.appellantId)} />
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-label">
                  <span className="font-semibold">{displayNameOf(names, appeal.appellantId)}</span>{" "}
                  <span className="text-muted-foreground">
                    {who} · {agoLabel(appeal.createdAt, now)}
                  </span>
                </span>
                <span className="text-body-lg whitespace-pre-wrap">{appeal.message}</span>
              </span>
            </div>
          </Section>

          <Section title="Original action" note="From the governance audit">
            <div className="rounded-container p-panel-p flex flex-col gap-3.5 shadow-[inset_0_0_0_1px_var(--color-hair)]">
              <dl className="m-0 grid grid-cols-[140px_1fr] gap-x-4 gap-y-2">
                <Fact label="Action" strong>
                  {outcomeLabel(disposition)}
                </Fact>
                <Fact label="Where">{appealWhereOf({ disposition }, names)}</Fact>
                <Fact label="Duration">{dispositionDurationLabel(disposition)}</Fact>
                <Fact label="Reason category">
                  {REASON_LABEL[disposition.reason] ?? disposition.reason}
                </Fact>
                <Fact label="Decided by">{conflict ? `${actor} (you)` : actor}</Fact>
                <Fact label="Through">{dispositionThroughLabel(disposition)}</Fact>
                <Fact label="When">{stampUtc(disposition.createdAt)}</Fact>
              </dl>
              {snapshot !== null && (
                <div className="bg-fill-3 rounded-control flex flex-col gap-1 px-3 py-2.5">
                  <span className="text-caption text-muted-foreground">
                    Message snapshot · {appealWhereOf({ disposition }, names)}
                  </span>
                  <span className="text-body [overflow-wrap:anywhere]">{snapshot}</span>
                </div>
              )}
              {disposition.detail !== null && (
                <div className="flex flex-col gap-0.5 pl-3 shadow-[inset_2px_0_0_var(--color-border)]">
                  <span className="text-caption text-muted-foreground">
                    {conflict ? "Your note" : `${actor}’s note`}
                  </span>
                  <span className="text-body">{disposition.detail}</span>
                </div>
              )}
              {disposition.reportId !== null && (
                <OpsLink
                  href={opsPaths.report(disposition.reportId)}
                  className="text-label text-info inline-flex items-center gap-1 self-start hover:underline"
                >
                  Open the report it came from
                  <OpsIcon name="forward" size={12} strokeWidth={2} />
                </OpsLink>
              )}
            </div>
          </Section>
        </div>

        <aside
          aria-label="Decision"
          className="border-hair px-page-x flex w-[340px] shrink-0 flex-col gap-4 overflow-y-auto border-l pt-5 pb-8 pl-5"
        >
          <dl className="m-0 grid grid-cols-[104px_1fr] gap-x-3 gap-y-2">
            <Fact label="Status" strong>
              {decided ? "Decided" : "Open"}
            </Fact>
            <Fact label="Time left">
              {decided ? "—" : `${timeLeftLabel(Date.parse(appeal.slaDueAt), now)} of 72h`}
            </Fact>
            <Fact label="Submitted">{`${agoLabel(appeal.createdAt, now)} · within 7 days`}</Fact>
          </dl>

          {conflict && !decided && (
            <div
              role="note"
              data-testid="appeal-conflict"
              className="rounded-container bg-warning/10 flex gap-2 px-3 py-2.5 shadow-[inset_0_0_0_1px_color-mix(in_oklch,var(--color-warning)_28%,transparent)]"
            >
              <OpsIcon
                name="shield"
                size={14}
                strokeWidth={2}
                className="text-warning mt-0.5 shrink-0"
              />
              <span className="flex flex-col gap-0.5">
                <span className="text-label font-semibold">You made the original decision</span>
                <span className="text-caption">
                  Someone else has to review this appeal. You can read it, but not decide it.
                </span>
              </span>
            </div>
          )}

          {decided && (
            <div
              role="status"
              className="rounded-container flex gap-2 px-3 py-2.5 shadow-[inset_0_0_0_1px_var(--color-hair)]"
            >
              <OpsIcon
                name={appeal.status === "accepted" ? "check" : "x"}
                size={14}
                strokeWidth={2}
                className={
                  appeal.status === "accepted"
                    ? "text-success mt-0.5 shrink-0"
                    : "text-muted-foreground mt-0.5 shrink-0"
                }
              />
              <span className="flex flex-col gap-0.5">
                <span className="text-label font-semibold">
                  {appeal.status === "accepted" ? "Accepted" : "Rejected"}
                </span>
                <span className="text-caption text-muted-foreground">
                  {appeal.status === "accepted"
                    ? disposition.revokedAt !== null
                      ? "The action was undone and marked as a false positive."
                      : "Marked as a false positive."
                    : "The action stays."}{" "}
                  Decided by {actorNameOf(names, appeal.reviewerId ?? "")}
                  {appeal.decidedAt === null
                    ? ""
                    : ` ${agoLabel(appeal.decidedAt, now).toLowerCase()}`}
                  .
                </span>
                {appeal.decisionReason !== null && (
                  <span className="text-caption">Note: {appeal.decisionReason}</span>
                )}
              </span>
            </div>
          )}

          {!conflict && !decided && (
            <>
              <div className="rounded-container bg-fill-3 flex flex-col gap-1.5 px-3 py-2.5">
                <span className="text-label font-semibold">If you accept</span>
                {effects.map((effect) => (
                  <span key={effect} className="text-caption flex gap-1.5">
                    <span aria-hidden="true" className="text-muted-foreground">
                      •
                    </span>
                    <span>{effect}</span>
                  </span>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="small"
                  onClick={() => ask("rejected")}
                >
                  Reject
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="small"
                  onClick={() => ask("accepted")}
                >
                  {accept}
                </Button>
              </div>
              <span className="text-caption text-muted-foreground">
                Either way the appellant gets the result as a notice. This is final: they can’t
                appeal this action again.
              </span>
            </>
          )}
        </aside>
      </div>

      {dialog !== null && (
        <Dialog open onOpenChange={(next) => !next && setDialog(null)}>
          <DialogContent role="alertdialog" className="max-w-[480px]">
            <DialogHeader>
              <DialogTitle>
                {dialog === "accepted" ? `${accept}?` : "Reject this appeal?"}
              </DialogTitle>
              <DialogDescription className="text-body-lg">
                {dialog === "accepted" ? effects.join(" ") : "The action stays as it is."}
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-4">
              <OpsNoteField
                id="ops-appeal-note"
                note={note}
                rows={3}
                placeholder="Why are you deciding this way? This goes into the audit log."
              />
              <span className="text-caption text-muted-foreground">
                {dialog === "accepted"
                  ? "They see “Appeal accepted. This decision was reversed.”"
                  : "They see that the appeal was rejected. They can’t appeal this action again."}
              </span>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" size="small" onClick={() => setDialog(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                size="small"
                loading={decision.isPending}
                onClick={() => void confirm()}
              >
                {dialog === "accepted" ? accept : "Reject"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </OpsPageFrame>
  );
}
