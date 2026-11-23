import type { ReactNode } from "react";
import { Trans } from "@lingui/react/macro";
import { Smartphone, WifiOff } from "lucide-react";

import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

/** 结果态的统一骨架：圆形图标 + 标题 + 说明 + 动作（稿 web-login 的 scanned / error 两态同形）。 */
export function PairingOutcome({
  tone,
  icon,
  title,
  children,
  note,
  actions,
  testId,
}: {
  readonly tone: "success" | "muted";
  readonly icon: ReactNode;
  readonly title: ReactNode;
  readonly children: ReactNode;
  /** 说明下方的次级小字（scanned 态的防冒用提示）。 */
  readonly note?: ReactNode;
  readonly actions?: ReactNode;
  readonly testId: string;
}) {
  return (
    <div
      data-testid={testId}
      className="flex flex-1 flex-col items-center justify-center gap-3 text-center"
    >
      <span
        className={cn(
          "flex size-13 items-center justify-center rounded-full",
          tone === "success" && "bg-success/15 text-success",
          tone === "muted" && "bg-fill-2 text-muted-foreground",
        )}
      >
        {icon}
      </span>
      <span className="text-title font-semibold">{title}</span>
      <span className="text-muted-foreground text-body-lg max-w-72">{children}</span>
      {note ? <span className="text-text-3 text-label max-w-75">{note}</span> : null}
      {actions ? <div className="flex gap-2">{actions}</div> : null}
    </div>
  );
}

/** 已扫码、等手机在原生确认窗点 Log in（ADR-0208 §1）：不显示任何账户 / 手机信息（§2）。 */
export function PairingScanned({ onCancel }: { readonly onCancel: () => void }) {
  return (
    <PairingOutcome
      testId="pairing-scanned"
      tone="success"
      icon={
        <Smartphone className="size-6" aria-hidden="true">
          <path d="m9 11 2 2 4-4" />
        </Smartphone>
      }
      title={<Trans>Scanned</Trans>}
      actions={
        <Button variant="ghost" size="small" onClick={onCancel} data-testid="pairing-cancel">
          <Trans>Cancel</Trans>
        </Button>
      }
      note={
        <Trans>Didn’t scan this yourself? Cancel — someone may be trying to log in as you.</Trans>
      }
    >
      <Trans>Tap Log in on your phone to finish.</Trans>
    </PairingOutcome>
  );
}

export function PairingError({ onRetry }: { readonly onRetry: () => void }) {
  return (
    <PairingOutcome
      testId="pairing-error"
      tone="muted"
      icon={<WifiOff className="size-6" aria-hidden="true" />}
      title={<Trans>Couldn’t reach Sigla</Trans>}
      actions={
        <Button variant="secondary" onClick={onRetry}>
          <Trans>Try again</Trans>
        </Button>
      }
    >
      <Trans>Check your connection and try again. Nothing was signed.</Trans>
    </PairingOutcome>
  );
}
