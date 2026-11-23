// 申诉一条处置（ADR-0282 §5；SIGLA-2335 照 `web-group-appeal` 稿）：处置摘要（处置 / 原因 / 时间 / 谁复核）+ 理由
// （≤ 1000 字）→ 提交后换成「已提交」。自建群 staff 的处置由本群 admin 复核，并提示可举报群到 Sigla；其余由 Sigla 复核。
// 入口：处置通知横幅的 Appeal、封禁 / 被移出私密群面板的 Appeal。
import { useState, type ReactNode } from "react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Check } from "lucide-react";

import {
  useNoticeReasonTitle,
  type GroupAppealDecision,
  type GroupAppealsState,
  type GroupNoticeBanner,
  type GroupView,
} from "@sigla/social";
import {
  APPEAL_MESSAGE_MAX_LENGTH,
  decisionTimeOf,
  groupAppealSummaryOf,
  untilLabel,
} from "@sigla/social/shell";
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
import { Textarea } from "@sigla/uikit/ui/textarea";

export function GroupAppealDialog({
  banner,
  group,
  appeals,
  onClose,
}: {
  /** 要申诉的处置；null = 关着。 */
  readonly banner: GroupNoticeBanner | null;
  readonly group: GroupView;
  readonly appeals: GroupAppealsState;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open={banner !== null} onOpenChange={(next) => !next && onClose()}>
      {banner !== null && (
        <AppealBody
          key={banner.notice.noticeId}
          banner={banner}
          group={group}
          appeals={appeals}
          onClose={onClose}
        />
      )}
    </Dialog>
  );
}

function AppealBody({
  banner,
  group,
  appeals,
  onClose,
}: {
  readonly banner: GroupNoticeBanner;
  readonly group: GroupView;
  readonly appeals: GroupAppealsState;
  readonly onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const [message, setMessage] = useState("");
  const [sent, setSent] = useState(false);
  const summary = groupAppealSummaryOf(group, banner.notice, banner.mutedMinutes);
  const byAdmins = summary.reviewer === "group-admins";
  const reason = useNoticeReasonTitle(summary.reason);
  // 渲染期固定一次「现在」：当天的处置写 Today 14:22，否则写日期。
  const [nowMs] = useState(() => Date.now());
  const when = decisionTimeOf(i18n, summary.at, nowMs);
  const time = when?.label ?? "";
  const date = when === null ? "" : when.today ? t({ message: `Today ${time}` }) : when.label;

  if (sent)
    return (
      <DialogContent data-testid="group-appeal-sent" size="sm">
        <span
          aria-hidden="true"
          className="bg-long/14 text-long flex size-9 items-center justify-center rounded-full"
        >
          <Check className="size-[18px]" strokeWidth={2.4} />
        </span>
        <DialogHeader>
          <DialogTitle>{t`Appeal submitted`}</DialogTitle>
          <DialogDescription>
            {byAdmins
              ? t`This group’s admins will review it and you’ll be notified of the result.`
              : t`Sigla will review it within 72 hours and you’ll be notified of the result.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            size="small"
            variant="primary"
            data-testid="group-appeal-done"
            onClick={onClose}
          >
            {t`Done`}
          </Button>
        </DialogFooter>
      </DialogContent>
    );

  const submit = () => {
    void appeals.submit(group.groupId, banner.notice.noticeId, message.trim()).then((error) => {
      if (error === null) setSent(true);
      else if (error === "APPEAL_WINDOW_CLOSED")
        toast.error(t`The 7-day appeal window has closed.`);
      else if (error === "APPEAL_EXISTS") toast.error(t`You already appealed this decision.`);
      else toast.error(t`Couldn’t submit the appeal. Try again.`);
    });
  };

  return (
    <DialogContent data-testid="group-appeal-dialog" size="sm">
      <DialogHeader>
        <DialogTitle>{t`Appeal this decision`}</DialogTitle>
        <DialogDescription>
          {byAdmins
            ? t`Tell us why you think this was a mistake. You can appeal each decision once, within 7 days.`
            : t`Tell us why you think this was a mistake. You can appeal each decision once, within 7 days. Someone other than the person who made it will review your appeal.`}
        </DialogDescription>
      </DialogHeader>
      <dl
        data-testid="group-appeal-summary"
        className="bg-fill-2 rounded-container text-label flex flex-col gap-1.5 p-3"
      >
        <SummaryRow label={t`Decision`}>
          <DecisionLabel decision={summary.decision} nowMs={nowMs} />
        </SummaryRow>
        <SummaryRow label={t`Reason`}>{reason}</SummaryRow>
        <SummaryRow label={t`Date`}>{date}</SummaryRow>
        <SummaryRow label={t`Reviewed by`}>
          {byAdmins ? t`This group’s admins` : t`Sigla`}
        </SummaryRow>
      </dl>
      <label className="flex flex-col gap-1.5">
        <span className="text-label font-medium">{t`Why should we take another look?`}</span>
        <Textarea
          data-testid="group-appeal-message"
          className="min-h-24"
          value={message}
          maxLength={APPEAL_MESSAGE_MAX_LENGTH}
          onChange={(event) => setMessage(event.target.value)}
          placeholder={t`Explain what happened`}
        />
        <span className="text-caption text-text-3 self-end tabular-nums">
          {message.length} / {APPEAL_MESSAGE_MAX_LENGTH}
        </span>
      </label>
      {byAdmins && (
        <p data-testid="group-appeal-admins-note" className="text-caption text-muted-foreground">
          {t`An admin who didn’t make this decision reviews it. If no other admin can, the owner takes another look. If you think this group’s staff are misusing their role, you can also report the group to Sigla.`}
        </p>
      )}
      <DialogFooter>
        <Button type="button" size="small" variant="outline" onClick={onClose}>
          {t`Cancel`}
        </Button>
        <Button
          type="button"
          size="small"
          variant="primary"
          data-testid="group-appeal-submit"
          disabled={message.trim() === "" || appeals.submitting}
          loading={appeals.submitting}
          onClick={submit}
        >
          {t`Submit appeal`}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

function SummaryRow({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

/** 申诉摘要的「处置」（照稿 SANCTION.action）。 */
function DecisionLabel({
  decision,
  nowMs,
}: {
  readonly decision: GroupAppealDecision;
  readonly nowMs: number;
}) {
  const { i18n } = useLingui();
  switch (decision.kind) {
    case "muted-for":
      return (
        <Plural value={decision.minutes} one="Muted for # minute" other="Muted for # minutes" />
      );
    case "muted-until": {
      const until = untilLabel(i18n, decision.until, nowMs);
      return until === null ? <Trans>Muted</Trans> : <Trans>Muted until {until}</Trans>;
    }
    case "muted":
      return <Trans>Muted</Trans>;
    case "message_removed":
      return <Trans>Message removed</Trans>;
    case "message_held":
      return <Trans>Message held for review</Trans>;
    case "kick":
      return <Trans>Removed from the group</Trans>;
    case "ban":
      return <Trans>Banned from the group</Trans>;
    case "social_suspended":
      return <Trans>Social features suspended</Trans>;
  }
}
