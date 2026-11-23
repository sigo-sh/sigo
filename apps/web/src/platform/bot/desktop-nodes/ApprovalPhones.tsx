// 审批手机（SIGLA-2252 / 2264 / 2266，规格 §4.4 / §10.1 / §10.2，稿 web-desktop-approver-qr）：列表与删除在
// `DesktopNodeDetail` 里画，这里只做只在这台电脑上的「添加审批手机」二维码。二维码里有一次性 `k`，只走屏幕与摄像头；
// 手机扫码后由本机加固确认窗收尾，渲染层拿不到结论，只看 main 推来的列表里多了哪一部（扫过码 = `approverConfirming`）。
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { CheckCircle2, Laptop } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";

import { Button } from "@sigla/uikit/ui/button";
import { Dialog } from "@sigla/uikit/ui/dialog";

import {
  formatMinutesSeconds,
  useSecondsLeft,
} from "@/account/components/pairing-login/useCountdown";

import {
  DesktopDialogContent,
  DesktopDialogFooter,
  DesktopDialogHeader,
} from "./desktopDialogFrame";

export type ApproverItem = { readonly approverId: string; readonly deviceName: string };

export type ApproverPairing =
  | { readonly kind: "code"; readonly code: string; readonly expiresAt: number }
  | { readonly kind: "failed" };

type AddApprovalPhoneProps = {
  /** null = 码还在路上（只出标题与关闭）。 */
  readonly pairing: ApproverPairing | null;
  /** 开码时已有的审批手机：之后多出来的那一部就是刚扫码加的。 */
  readonly baseline: readonly string[];
  readonly approvers: readonly ApproverItem[];
  /** 已扫码、本机加固确认窗正等点 Add 的手机名（main 推来）；没有 = null。 */
  readonly approverConfirming: string | null;
  /** 接入引导第 3 步：标题上方「Step 3 of 3」、按钮写「跳过」。 */
  readonly onboarding: boolean;
  readonly onRefresh: () => void;
  readonly onClose: () => void;
};

/** 「添加审批手机」弹窗（只在桌面壳，详情里的「Add phone…」）：二维码 + 倒计时；过期后可换新码。 */
export function AddApprovalPhoneDialog({
  open,
  ...props
}: AddApprovalPhoneProps & { readonly open: boolean }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && props.onClose()}>
      <DesktopDialogContent testId="add-approval-phone">
        <AddApprovalPhoneContent {...props} />
      </DesktopDialogContent>
    </Dialog>
  );
}

/** 弹窗内容（详情入口与接入引导第 3 步共用，后者嵌在引导的同一个对话框里，三步不跳宽）。 */
export function AddApprovalPhoneContent({
  pairing,
  baseline,
  approvers,
  approverConfirming,
  onboarding,
  onRefresh,
  onClose,
}: AddApprovalPhoneProps) {
  const { t, i18n } = useLingui();
  // 码还没到（`pairing` = null）时没有基线可比：不能把已有的手机当成「刚加上」。
  const added =
    pairing === null
      ? null
      : (approvers.find((approver) => !baseline.includes(approver.approverId)) ?? null);
  const secondsLeft = useSecondsLeft(pairing?.kind === "code" ? pairing.expiresAt : null);
  const scanned = added === null && pairing?.kind === "code" && approverConfirming !== null;
  const deviceName = approverConfirming;
  const expired = pairing?.kind === "code" && secondsLeft === 0;

  return (
    <>
      <DesktopDialogHeader
        step={onboarding ? 3 : null}
        title={onboarding ? t`Add an approval phone` : t`Add approval phone`}
        description={t`When you’re away from this computer, bots can ask your phone instead. Open Sigla on your phone, tap the scan icon on Account, and scan this code.`}
      />
      {added !== null ? (
        <div
          className="flex flex-col items-center gap-2 py-4 text-center"
          data-testid="add-approval-phone-added"
        >
          <CheckCircle2 className="text-success size-8" strokeWidth={1.5} aria-hidden="true" />
          <span className="text-body text-foreground font-medium">{added.deviceName}</span>
          <span className="text-label text-muted-foreground">{t`Added as an approval phone.`}</span>
        </div>
      ) : scanned ? (
        <div
          className="flex flex-col items-center gap-2 py-4 text-center"
          data-testid="add-approval-phone-scanned"
        >
          <span
            aria-hidden="true"
            className="bg-fill-2 text-foreground flex size-12 items-center justify-center rounded-full"
          >
            <Laptop className="size-5.5" strokeWidth={1.5} />
          </span>
          <span className="text-body text-foreground font-medium">{t`Confirm on this computer`}</span>
          <span className="text-label text-muted-foreground max-w-85">
            <Trans>
              {deviceName} scanned the code. Click Add in the window that opened on this computer to
              finish.
            </Trans>
          </span>
        </div>
      ) : pairing?.kind === "failed" ? (
        <p
          className="text-label text-muted-foreground py-4"
          data-testid="add-approval-phone-failed"
        >
          {t`This computer isn’t connected right now. Check that “Allow Bot to use this computer” is on and try again.`}
        </p>
      ) : pairing?.kind === "code" ? (
        <div className="flex flex-col items-center gap-3 py-2">
          <div className="rounded-container relative size-52 bg-white p-3">
            <div className={expired ? "opacity-10" : undefined}>
              <QRCodeSVG
                value={pairing.code}
                size={184}
                level="M"
                data-testid="add-approval-phone-qr"
              />
            </div>
          </div>
          <span className="text-label text-muted-foreground text-center tabular-nums">
            {expired
              ? t`This code has expired.`
              : i18n._(
                  msg({
                    message: `Expires in ${ph({ time: formatMinutesSeconds(secondsLeft) })}. After you scan, confirm on this computer.`,
                  }),
                )}
          </span>
        </div>
      ) : null}
      <DesktopDialogFooter>
        {added === null && !scanned && (expired || pairing?.kind === "failed") ? (
          <Button
            type="button"
            variant="outline"
            onClick={onRefresh}
            data-testid="add-approval-phone-refresh"
          >
            {t`Show a new code`}
          </Button>
        ) : null}
        <Button
          type="button"
          variant={added === null ? "ghost" : "secondary"}
          onClick={onClose}
          data-testid="add-approval-phone-close"
        >
          {added !== null ? t`Done` : onboarding ? t`Skip for now` : t`Cancel`}
        </Button>
      </DesktopDialogFooter>
    </>
  );
}
