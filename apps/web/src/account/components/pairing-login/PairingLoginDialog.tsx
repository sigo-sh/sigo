/**
 * 扫码登录弹窗（ADR-0207 §3，稿 web-login）：Web / 桌面唯一的登录方式——用 Sigla App 扫码。
 *
 * 码 → 手机扫码后显示「Scanned」（不带账户信息，ADR-0208 §2）→ 手机原生确认窗 Face ID → 弹窗自动关闭、
 * 继续被登录拦下的动作并 toast「Logged in」（未入金带「Deposit」，§1）。手机取消自动换码并提示一行，网络错误一态。打开当帧就有码（本机出码、后台登记，ADR-0207 修订 2026-11-06）。弹窗开着时码到期静默换新，标签页在后台 / 离线时停在「已过期」。
 * 状态机在 `@sigla/users`（`createComputerPairing`），本组件只渲染。
 */
import type { ReactNode } from "react";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { Download, Smartphone, X } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";

import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { toast } from "@sigla/uikit/ui/sonner";
import type { ComputerPairingSnapshot } from "@sigla/users";

import { usePairingLogin } from "@/platform/auth/paired-phone/usePairingLogin";
import { useOpenDeposit } from "@/platform/shell/fundingDialogStore";

import { PairingError, PairingScanned } from "./PairingLoginStates";
import { formatMinutesSeconds, useSecondsLeft } from "./useCountdown";

/** 「Get the Sigla App」落到下载页（同一页兼作未装 App 扫码的落点 `/pair/<pairingId>`）。 */
const DOWNLOAD_PAGE = "/pair";
const QR_SIZE = 184;

function QrFrame({
  children,
  faded = false,
}: {
  readonly children?: ReactNode;
  readonly faded?: boolean;
}) {
  return (
    <div className="rounded-container relative size-52 bg-white p-3">
      <div className={faded ? "opacity-10" : undefined}>{children}</div>
    </div>
  );
}

function PairingCode({
  pairUrl,
  expiresAt,
  cancelledOnPhone,
}: {
  readonly pairUrl: string;
  readonly expiresAt: number;
  readonly cancelledOnPhone: boolean;
}) {
  const secondsLeft = useSecondsLeft(expiresAt);
  return (
    <>
      {cancelledOnPhone ? (
        <span
          role="status"
          data-testid="pairing-cancelled-on-phone"
          className="bg-fill-2 text-muted-foreground text-label inline-flex h-6.5 items-center gap-1.5 rounded-full px-2.5"
        >
          <Smartphone className="size-3.5" aria-hidden="true" />
          <Trans>Cancelled on your phone · here’s a new code</Trans>
        </span>
      ) : null}
      {/* data-pair-url：「测试替手机」的 E2E 从这里读码（二维码里本来就是它，ADR-0207 §7）。 */}
      <div data-pair-url={pairUrl}>
        <QrFrame>
          <QRCodeSVG value={pairUrl} size={QR_SIZE} level="M" data-testid="pairing-qr" />
        </QrFrame>
      </div>
      <ol className="text-muted-foreground text-label flex flex-col gap-1.5 self-stretch">
        <li className="flex gap-2">
          <span className="bg-fill-2 text-foreground text-caption flex size-4 shrink-0 items-center justify-center rounded-full">
            {1}
          </span>
          <Trans>Open Sigla on your phone and tap the scan icon on Account.</Trans>
        </li>
        <li className="flex gap-2">
          <span className="bg-fill-2 text-foreground text-caption flex size-4 shrink-0 items-center justify-center rounded-full">
            {2}
          </span>
          <Trans>Tap Log in on your phone and confirm with Face ID.</Trans>
        </li>
      </ol>
      <span className="text-text-3 text-label" data-testid="pairing-countdown">
        <Trans>Refreshes automatically · {formatMinutesSeconds(secondsLeft)}</Trans>
      </span>
    </>
  );
}

function PairingExpired({ onRetry }: { readonly onRetry: () => void }) {
  return (
    <>
      <div className="relative" data-testid="pairing-expired">
        {/* 稿上「已过期」的淡化码位底图（码已失效、等用户点换码），不是加载占位。 */}
        <QrFrame faded>
          <Skeleton className="size-46" />
        </QrFrame>
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5">
          {/* 白底二维码框内：文字与按钮固定深色，不随主题翻转。 */}
          <span className="text-body-lg font-semibold text-black">
            <Trans>Code expired</Trans>
          </span>
          <Button size="small" className="bg-black text-white hover:bg-black/90" onClick={onRetry}>
            <Trans>Get a new code</Trans>
          </Button>
        </div>
      </div>
      <span className="text-muted-foreground text-label max-w-75 text-center">
        <Trans>
          This tab was in the background, so the code wasn’t refreshed. Codes last 2 minutes and
          work once.
        </Trans>
      </span>
    </>
  );
}

function PairingBody({
  snapshot,
  onRetry,
  onCancel,
}: {
  readonly snapshot: ComputerPairingSnapshot;
  readonly onRetry: () => void;
  readonly onCancel: () => void;
}) {
  // 码在弹窗第一帧之前就已出好（usePairingLogin），没有加载占位。
  // idle：挂载那一下、绘制之前；done：弹窗正在自动关闭（onDone 已触发），这一帧不出成功页。只留空码框撑住布局。
  switch (snapshot.status) {
    case "idle":
    case "done":
      return <QrFrame />;
    case "showing":
      return (
        <PairingCode
          pairUrl={snapshot.pairUrl}
          expiresAt={snapshot.expiresAt}
          cancelledOnPhone={snapshot.cancelledOnPhone}
        />
      );
    case "scanned":
      return <PairingScanned onCancel={onCancel} />;
    case "expired":
      return <PairingExpired onRetry={onRetry} />;
    case "error":
      return <PairingError onRetry={onRetry} />;
  }
}

export function PairingLoginDialog({
  onClose,
  onConnected,
}: {
  readonly onClose: () => void;
  readonly onConnected: () => void;
}) {
  const { i18n } = useLingui();
  const openDeposit = useOpenDeposit();
  // 手机确认 ⇒ 自动关窗并继续被拦下的动作（ADR-0208 §1，无成功页）。
  const { snapshot, restart, cancel } = usePairingLogin({
    onDone: ({ funded }) => {
      toast.success(
        i18n._(msg`Logged in`),
        funded ? undefined : { action: { label: i18n._(msg`Deposit`), onClick: openDeposit } },
      );
      onConnected();
    },
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {/* 稿 420 宽、头 60px（标题 18/24 600 + 32px 关闭钮）、体 24px 内距、脚通栏：自带头部与关闭钮，不走 DialogContent 的 20px 内距。 */}
      <DialogContent
        showCloseButton={false}
        data-testid="pairing-login-dialog"
        size="sm"
        className="text-body-lg gap-0 p-0"
      >
        <DialogHeader className="mb-0 h-15 flex-row items-center py-0 pr-3 pl-6">
          <DialogTitle className="text-title-lg flex-1 leading-6 font-semibold">
            <Trans>Log in to Sigla</Trans>
          </DialogTitle>
          <DialogClose
            aria-label={i18n._(msg({ message: "Close", context: "dialog-action" }))}
            className="text-muted-foreground hover:bg-fill hover:text-foreground rounded-control flex size-8 cursor-pointer items-center justify-center"
          >
            <X className="size-4" aria-hidden="true" />
          </DialogClose>
          <DialogDescription className="sr-only">
            <Trans>Scan with the Sigla App</Trans>
          </DialogDescription>
        </DialogHeader>
        <section className="mx-6 mb-6 flex min-h-95 flex-col items-center gap-4 pt-2 pb-1">
          <div className="flex flex-col gap-0.5 self-stretch">
            <span className="font-semibold">
              <Trans>Scan with the Sigla App</Trans>
            </span>
            <span className="text-muted-foreground text-label">
              <Trans>Your phone logs this computer in. Your recovery phrase never leaves it.</Trans>
            </span>
          </div>
          <PairingBody snapshot={snapshot} onRetry={restart} onCancel={cancel} />
        </section>
        <footer className="border-border rounded-b-surface text-label flex items-center gap-3 border-t px-6 py-3.5">
          <span className="text-muted-foreground flex-1">
            <Trans>No Sigla App yet? It creates a wallet for you.</Trans>
          </span>
          <Button variant="outline" size="small" asChild leftIcon={<Download aria-hidden="true" />}>
            <a href={DOWNLOAD_PAGE} target="_blank" rel="noopener noreferrer">
              <Trans>Get the Sigla App</Trans>
            </a>
          </Button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
