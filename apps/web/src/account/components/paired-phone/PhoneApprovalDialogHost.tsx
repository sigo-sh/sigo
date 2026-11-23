/**
 * 「在手机上确认」弹窗（ADR-0207 §2，稿 web-phone-request）：开启交易、提现、转账、续期、登出别的电脑——凡 master 动作发出
 * 手机待签请求，都在这一个弹窗里讲完：等待（明细 + 倒计时）→ 已批准 / 手机上拒绝 / 已过期。
 * 明细与手机确认面逐项一致；Web 只发起、展示进度，浏览器里不弹任何 master 签名。
 *
 * 「Cancel request」只放弃本机等待，手机上那条到期自动作废；出结局后留窗到用户点「Done / Close」。
 */
import type { JSX } from "react";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { Check, Clock, Smartphone, X } from "lucide-react";

import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@sigla/uikit/ui/dialog";
import { Spinner } from "@sigla/uikit/ui/spinner";
import type { PhoneSignPending, PhoneSignStatus } from "@sigla/users";

import {
  cancelPhoneSignRequest,
  usePhoneSignPending,
} from "@/platform/auth/paired-phone/usePhoneSignPending";

import { formatMinutesSeconds, useSecondsLeft } from "../pairing-login/useCountdown";
import { describePhoneRequest } from "./phoneRequestView";

const STATUS_ICON: Record<PhoneSignStatus, { icon: typeof Check; className: string }> = {
  waiting: { icon: Smartphone, className: "bg-fill-2 text-foreground" },
  approved: { icon: Check, className: "bg-success/16 text-success" },
  rejected: { icon: X, className: "bg-short/14 text-short" },
  expired: { icon: Clock, className: "bg-fill-2 text-muted-foreground" },
};

function PhoneApprovalDialog({ pending }: { readonly pending: PhoneSignPending }): JSX.Element {
  const { i18n } = useLingui();
  const secondsLeft = useSecondsLeft(pending.status === "waiting" ? pending.expiresAt : null);
  const view = describePhoneRequest(i18n, pending);
  const { status } = pending;
  const { icon: Icon, className: iconClass } = STATUS_ICON[status];
  const title = {
    waiting: i18n._(msg`Approve on your phone`),
    approved: i18n._(msg({ message: "Approved", context: "approval-status" })),
    rejected: i18n._(msg`Declined on your phone`),
    expired: i18n._(msg`Request expired`),
  }[status];
  const lead = {
    waiting: view.lead,
    approved: view.done,
    rejected: i18n._(msg`Nothing was signed. If that wasn’t you, check Devices.`),
    expired: i18n._(msg`Requests last 2 minutes and work once. Nothing was signed.`),
  }[status];

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) cancelPhoneSignRequest();
      }}
    >
      <DialogContent
        showCloseButton={false}
        size="sm"
        data-testid="phone-approval-dialog"
        data-status={status}
        className="text-body-lg gap-4 p-6"
      >
        <div className="flex flex-col items-center gap-2.5 text-center">
          <span className={cn("flex size-12 items-center justify-center rounded-full", iconClass)}>
            <Icon className="size-5.5" aria-hidden="true" />
          </span>
          <DialogTitle className="text-title leading-6 font-semibold">{title}</DialogTitle>
          <DialogDescription className="text-muted-foreground max-w-80">{lead}</DialogDescription>
        </div>

        {view.rows.length > 0 && (
          <dl className="divide-hair rounded-container flex flex-col divide-y shadow-[inset_0_0_0_1px_var(--border)]">
            {view.rows.map((row) => (
              <div key={row.label} className="flex items-baseline gap-3 px-3 py-2.5">
                <dt className="text-muted-foreground text-label w-24 shrink-0 leading-4">
                  {row.label}
                </dt>
                <dd className="min-w-0 flex-1 text-right font-medium break-all">{row.value}</dd>
              </div>
            ))}
          </dl>
        )}

        {status === "waiting" && (
          <>
            <div className="flex flex-col items-center gap-1.5 text-center">
              <span className="text-muted-foreground text-label inline-flex items-center gap-2 leading-4">
                <Spinner role="presentation" className="size-3.5" />
                <Trans>Sent to your phone · expires in {formatMinutesSeconds(secondsLeft)}</Trans>
              </span>
              <span className="text-text-3 text-label leading-4">
                <Trans>
                  No notification? Open Sigla on your phone — it’s waiting under Requests.
                </Trans>
              </span>
            </div>
            <Button
              variant="ghost"
              size="small"
              className="self-center"
              onClick={cancelPhoneSignRequest}
              data-testid="phone-approval-cancel"
            >
              <Trans>Cancel request</Trans>
            </Button>
          </>
        )}

        {status !== "waiting" && (
          <Button
            variant="primary"
            size="large"
            onClick={cancelPhoneSignRequest}
            data-testid="phone-approval-close"
          >
            {status === "approved" ? (
              <Trans>Done</Trans>
            ) : (
              <Trans context="dialog-action">Close</Trans>
            )}
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function PhoneApprovalDialogHost(): JSX.Element | null {
  const pending = usePhoneSignPending();
  return pending === null ? null : <PhoneApprovalDialog pending={pending} />;
}
