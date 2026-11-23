// 举报私信 / 举报账户（SIGLA-2147 / 2148 定稿）：选原因后交服务端；消息举报会冻结证据快照。
// 请求横幅的 Block and report 复用同一弹窗，确认后举报该请求消息、屏蔽发送者并删请求。
// 群 staff 的 Remove message…（SIGLA-2331）也复用：原因与举报同一套，作者收到带原因的处置通知、可申诉。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { ReportReason } from "@sigla/social";
import { DM_REPORT_REASONS } from "@sigla/social/shell";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";

export type DmReportMode = "message" | "user" | "group" | "block-request" | "remove-message";

export function DmReportDialog({
  open,
  mode,
  targetName,
  onClose,
  onReport,
}: {
  readonly open: boolean;
  readonly mode: DmReportMode;
  /** 对方名字（账户举报 / Block and report 的说明里用）。 */
  readonly targetName: string;
  readonly onClose: () => void;
  /** 返回 true = 已受理，弹窗关闭。 */
  readonly onReport: (reason: ReportReason) => Promise<boolean>;
}) {
  const { t, i18n } = useLingui();
  const [reason, setReason] = useState<ReportReason>(
    mode === "user" || mode === "group" ? "scam" : "spam",
  );
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const reasonLabel = (value: ReportReason): string => {
    switch (value) {
      case "spam":
        return t`Spam`;
      case "harassment":
        return t`Harassment`;
      case "scam":
        return t`Scam or fraud`;
      case "illegal":
        return t`Illegal content`;
      case "impersonation":
        return t`Impersonation or fake account`;
      case "other":
        return t`Something else`;
    }
  };
  const { title, description } = (() => {
    switch (mode) {
      case "block-request":
        return {
          title: t`Block and report`,
          description: i18n._(
            msg({
              message: `${ph({ targetName })} will be blocked and the request deleted. We keep a copy of the message and its images for review.`,
            }),
          ),
        };
      case "remove-message":
        return {
          title: t`Remove message`,
          description: t`The message is removed for everyone. Its author is told the reason and can appeal.`,
        };
      case "user":
        return {
          title: i18n._(msg({ message: `Report ${ph({ targetName })}` })),
          description: t`We review the account within 24 hours. To report a specific message, use Report on that message.`,
        };
      case "group":
        return {
          title: i18n._(msg({ message: `Report ${ph({ targetName })}` })),
          description: t`We review the group within 24 hours. Scam and impersonation reports go to the Sigla operations team.`,
        };
      case "message":
        return {
          title: t`Report message`,
          description: t`We keep a copy of the reported message and its images for review, even if it is unsent later.`,
        };
    }
  })();
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent data-testid="dm-report-dialog" size="sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div role="radiogroup" aria-label={t`Reason`} className="flex flex-col gap-1.5">
          {DM_REPORT_REASONS.map((value) => (
            <Button
              key={value}
              type="button"
              size="small"
              variant={reason === value ? "secondary" : "outline"}
              data-testid={`dm-report-reason-${value}`}
              role="radio"
              aria-checked={reason === value}
              className="h-8 justify-start px-3"
              onClick={() => setReason(value)}
            >
              {reasonLabel(value)}
            </Button>
          ))}
        </div>
        {failed && (
          <p data-testid="dm-report-error" className="text-caption text-destructive">
            {t`Couldn’t send the report. Try again.`}
          </p>
        )}
        <DialogFooter>
          <Button type="button" size="small" variant="outline" onClick={onClose} disabled={pending}>
            {t`Cancel`}
          </Button>
          <Button
            type="button"
            size="small"
            variant={mode === "remove-message" ? "destructive" : "primary"}
            data-testid="dm-report-submit"
            disabled={pending}
            onClick={() => {
              setPending(true);
              setFailed(false);
              void onReport(reason).then((ok) => {
                setPending(false);
                if (ok) onClose();
                else setFailed(true);
              });
            }}
          >
            {mode === "block-request"
              ? t`Block and report`
              : mode === "remove-message"
                ? t`Remove`
                : t`Report`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
