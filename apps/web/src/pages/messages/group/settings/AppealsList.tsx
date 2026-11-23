// 群设置 · Reports · Appeals（admin+，照 `web-group-settings-appeals` 稿；ADR-0282 §5）：对本群 staff 处置的申诉，
// 成立 / 驳回各过一次确认。申诉分给非处置人的 admin；群里没有其他 admin 时 owner 复议自己的处置（Reconsider your own action）。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Info } from "lucide-react";

import {
  useDurationLabel,
  useReasonLabel,
  type GroupAppealReviewView,
  type useGroupAppealReview,
} from "@sigla/social";
import {
  decisionTimeOf,
  groupTimeoutSecondsOf,
  parseReportEvidence,
  untilLabel,
} from "@sigla/social/shell";
import { Button } from "@sigla/uikit/ui/button";
import { toast } from "@sigla/uikit/ui/sonner";

import { useDmPeer } from "@/platform/social/useDmPeer";

import { GroupSettingsConfirm } from "./GroupSettingsConfirm";
import { PeerAvatar } from "./PeerAvatar";

type AppealReview = ReturnType<typeof useGroupAppealReview>;

/** 复核理由服务端必填（1–500 字），稿上没有输入框：按决定写固定说明（SIGLA-2333 偏差）。 */
const DECISION_REASON = {
  accepted: "Approved by group staff on appeal review.",
  rejected: "Upheld by group staff on appeal review.",
} as const;

export function AppealsList({
  selfId,
  appeals,
}: {
  readonly selfId: string;
  readonly appeals: AppealReview;
}) {
  const { t, i18n } = useLingui();
  const [confirm, setConfirm] = useState<{
    readonly appeal: GroupAppealReviewView;
    readonly handle: string;
    readonly decision: "accepted" | "rejected";
  } | null>(null);
  if (appeals.loading)
    return <span className="text-label text-muted-foreground">{t`Loading appeals…`}</span>;
  if (appeals.appeals.length === 0)
    return (
      <span className="text-label text-muted-foreground">{t`No appeals waiting for you.`}</span>
    );
  const own = confirm?.appeal.reconsider === true;
  const handle = confirm?.handle ?? "";
  const decide = () => {
    if (confirm === null) return;
    void appeals
      .decide(confirm.appeal.appealId, confirm.decision, DECISION_REASON[confirm.decision])
      .then((error) => {
        setConfirm(null);
        if (error === null) toast.success(t`Appeal reviewed.`);
        else if (error === "APPEAL_REVIEWER_CONFLICT")
          toast.error(t`Another admin must review your own decision.`);
        else toast.error(t`Couldn’t review the appeal. Try again.`);
      });
  };
  return (
    <div className="flex flex-col gap-3">
      {appeals.appeals.map((appeal) => (
        <AppealCard
          key={appeal.appealId}
          selfId={selfId}
          appeal={appeal}
          deciding={appeals.deciding === appeal.appealId}
          onDecide={(decision, who) => setConfirm({ appeal, handle: who, decision })}
        />
      ))}
      <GroupSettingsConfirm
        open={confirm !== null}
        testId={`group-settings-appeal-${confirm?.decision ?? "decide"}`}
        title={
          confirm?.decision === "accepted"
            ? own
              ? t`Reverse your decision?`
              : i18n._(msg({ message: `Approve ${ph({ handle })}’s appeal?` }))
            : own
              ? t`Keep your decision?`
              : i18n._(msg({ message: `Deny ${ph({ handle })}’s appeal?` }))
        }
        body={
          confirm === null ? (
            ""
          ) : (
            <AppealConfirmBody
              appeal={confirm.appeal}
              handle={handle}
              decision={confirm.decision}
            />
          )
        }
        confirmLabel={confirm?.decision === "accepted" ? t`Approve appeal` : t`Deny appeal`}
        variant="primary"
        pending={appeals.deciding !== null}
        onOpenChange={(next) => !next && setConfirm(null)}
        onConfirm={decide}
      />
    </div>
  );
}

function AppealCard({
  selfId,
  appeal,
  deciding,
  onDecide,
}: {
  readonly selfId: string;
  readonly appeal: GroupAppealReviewView;
  readonly deciding: boolean;
  readonly onDecide: (decision: "accepted" | "rejected", handle: string) => void;
}) {
  const { t, i18n } = useLingui();
  const [nowMs] = useState(() => Date.now());
  const reasonLabel = useReasonLabel();
  const durationLabel = useDurationLabel();
  const appellant = useDmPeer(appeal.appellantId);
  const actor = useDmPeer(appeal.disposition.actorId);
  const handle = appellant.user?.username ? `@${appellant.user.username}` : appellant.name;
  const actorHandle =
    appeal.disposition.actorId === selfId
      ? t`You`
      : actor.user?.username
        ? `@${actor.user.username}`
        : actor.name;
  const disposition = appeal.disposition;
  const decision = (() => {
    switch (disposition.kind) {
      case "message_remove":
        return t`Message removed`;
      case "message_hold":
        return t`Message held for review`;
      case "member_timeout": {
        const seconds = groupTimeoutSecondsOf(disposition.createdAt, disposition.expiresAt);
        return seconds === null
          ? t`Muted`
          : i18n._(msg({ message: `Muted for ${ph({ duration: durationLabel(seconds) })}` }));
      }
      case "member_kick":
        return t`Removed from the group`;
      case "member_ban":
        return t`Banned`;
      default:
        return t`Restricted`;
    }
  })();
  const decidedAt = decisionTimeOf(i18n, disposition.createdAt, nowMs);
  const submittedAt = decisionTimeOf(i18n, appeal.createdAt, nowMs);
  const evidence = parseReportEvidence(disposition.evidenceJson);
  const facts = [
    { label: t`Decision`, value: decision },
    { label: t`Reason`, value: reasonLabel(disposition.reason) },
    {
      label: t`Decided by`,
      value:
        decidedAt === null
          ? actorHandle
          : decidedAt.today
            ? i18n._(
                msg({ message: `${ph({ actorHandle })} · Today ${ph({ time: decidedAt.label })}` }),
              )
            : i18n._(msg({ message: `${ph({ actorHandle })} · ${ph({ time: decidedAt.label })}` })),
    },
  ];
  return (
    <div
      className="border-hair rounded-container flex flex-col gap-2.5 border p-3.5"
      data-testid={`group-appeal-${appeal.appealId}`}
    >
      <div className="flex items-center gap-2.5">
        <PeerAvatar avatar={appellant.user?.avatar} className="size-7" />
        <span className="flex min-w-0 flex-1 flex-col gap-px">
          <span className="text-body">
            <span className="font-semibold">{handle}</span> {t`appealed`}
          </span>
          {submittedAt !== null && (
            <span className="text-label text-muted-foreground">
              {submittedAt.today
                ? i18n._(msg({ message: `Submitted today at ${ph({ time: submittedAt.label })}` }))
                : i18n._(msg({ message: `Submitted ${ph({ time: submittedAt.label })}` }))}
            </span>
          )}
        </span>
      </div>
      <dl className="grid grid-cols-[96px_1fr] gap-x-3 gap-y-1">
        {facts.map((fact) => (
          <div key={fact.label} className="contents">
            <dt className="text-label text-muted-foreground">{fact.label}</dt>
            <dd className="text-label">{fact.value}</dd>
          </div>
        ))}
      </dl>
      {evidence?.body ? (
        <div className="bg-fill-3 rounded-control flex flex-col gap-0.5 px-3 py-2.5">
          <span className="text-caption text-muted-foreground">{decision}</span>
          <span className="text-body [overflow-wrap:anywhere]">{evidence.body}</span>
        </div>
      ) : null}
      <div className="flex flex-col gap-0.5 pl-3 shadow-[inset_2px_0_0_var(--border)]">
        <span className="text-caption text-muted-foreground">{t`Why they’re appealing`}</span>
        <span className="text-body whitespace-pre-wrap">{appeal.message}</span>
      </div>
      {appeal.reconsider === true && (
        <div
          role="note"
          className="bg-info/8 border-info/25 rounded-control flex gap-2 border px-3 py-2.5"
        >
          <Info className="text-info mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span className="flex flex-col gap-0.5">
            <span className="text-label font-semibold">{t`Reconsider your own action`}</span>
            <span className="text-caption">
              {t`There’s no other admin to review this, so it comes back to you as the owner. Look at it fresh: approving reverses your decision.`}
            </span>
          </span>
        </div>
      )}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          size="small"
          variant="outline"
          disabled={deciding}
          data-testid={`group-appeal-deny-${appeal.appealId}`}
          onClick={() => onDecide("rejected", handle)}
        >
          {t`Deny appeal`}
        </Button>
        <Button
          type="button"
          size="small"
          variant="primary"
          disabled={deciding}
          data-testid={`group-appeal-approve-${appeal.appealId}`}
          onClick={() => onDecide("accepted", handle)}
        >
          {t`Approve appeal`}
        </Button>
      </div>
    </div>
  );
}

/** 申诉确认的说明按处置类型写（照稿：禁言 → 「The mute ends now…」/「The mute stays until…」；删消息 → 恢复 / 保持删除）。 */
function AppealConfirmBody({
  appeal,
  handle,
  decision,
}: {
  readonly appeal: GroupAppealReviewView;
  readonly handle: string;
  readonly decision: "accepted" | "rejected";
}) {
  const { t, i18n } = useLingui();
  const [nowMs] = useState(() => Date.now());
  const disposition = appeal.disposition;
  const until =
    disposition.expiresAt === null ? null : untilLabel(i18n, disposition.expiresAt, nowMs);
  const finalNote = i18n._(
    msg({
      message: `${ph({ handle })} will be told the decision is final, and that they can report the group to Sigla if they think it was unfair.`,
    }),
  );
  if (decision === "accepted") {
    if (disposition.kind === "member_timeout")
      return i18n._(
        msg({
          message: `The mute ends now and ${ph({ handle })} can post again. They’ll be told their appeal was approved.`,
        }),
      );
    if (disposition.kind === "message_remove" || disposition.kind === "message_hold")
      return i18n._(
        msg({
          message: `${ph({ handle })}’s message is restored for everyone and they’re told their appeal was approved.`,
        }),
      );
    if (disposition.kind === "member_ban")
      return i18n._(
        msg({
          message: `The ban is lifted now and ${ph({ handle })} can join again. They’ll be told their appeal was approved.`,
        }),
      );
    return i18n._(
      msg({
        message: `The decision is reversed now and ${ph({ handle })} is told their appeal was approved.`,
      }),
    );
  }
  if (disposition.kind === "member_timeout" && until !== null)
    return `${i18n._(msg({ message: `The mute stays until ${ph({ until })}.` }))} ${finalNote}`;
  if (disposition.kind === "message_remove") return `${t`The message stays removed.`} ${finalNote}`;
  return `${t`The decision stays.`} ${finalNote}`;
}
