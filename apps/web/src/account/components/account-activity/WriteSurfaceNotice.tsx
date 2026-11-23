/**
 * WriteSurfaceNotice —— 写确认面的落定提示（ADR-0204）：`notSent` 明说可放心重试；`unknown`（verify 态）
 * 告诉用户去核实，并给「关闭」「我已核实」。`rejected` 不占位——拒单原因已在回执 toast 里。
 */
import type { JSX, ReactNode } from "react";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import { Alert, AlertDescription, AlertTitle } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";

import type { WriteSurfaceState } from "./useWriteSurfaceLifecycle";

type SettledState = Extract<WriteSurfaceState, "notSent" | "rejected" | "unknown">;

/** 落定态 → 标题。穷尽：回执新增一态时编译期补齐；null = 不占位。 */
const SETTLED_TITLES: Readonly<Record<SettledState, MessageDescriptor | null>> = {
  notSent: msg`Order not sent. You can safely try again.`,
  rejected: null,
  unknown: msg`Order result unknown`,
};

function isSettled(state: WriteSurfaceState): state is SettledState {
  return state === "notSent" || state === "rejected" || state === "unknown";
}

export function WriteSurfaceNotice({
  state,
  testIdPrefix,
  unknownDescription,
  onVerified,
  onClose,
  className,
}: {
  readonly state: WriteSurfaceState;
  /** testid：`<prefix>-result-not-sent` / `<prefix>-result-unknown`。 */
  readonly testIdPrefix: string;
  /** verify 态正文：各市场让用户去查的权威列表不同。 */
  readonly unknownDescription?: ReactNode;
  readonly onVerified: () => void;
  readonly onClose: () => void;
  readonly className?: string;
}): JSX.Element | null {
  const { i18n } = useLingui();
  if (!isSettled(state)) return null;
  const title = SETTLED_TITLES[state];
  if (title === null) return null;
  if (state === "notSent") {
    return (
      <Alert className={className} data-testid={`${testIdPrefix}-result-not-sent`}>
        <AlertTitle>{i18n._(title)}</AlertTitle>
      </Alert>
    );
  }
  return (
    <Alert
      variant="destructive"
      className={className}
      data-testid={`${testIdPrefix}-result-unknown`}
    >
      <AlertTitle>{i18n._(title)}</AlertTitle>
      <AlertDescription className="flex flex-col gap-3">
        {unknownDescription ?? (
          <Trans>
            Check your open orders and trade history to confirm whether it went through.
          </Trans>
        )}
        <div className="flex gap-2">
          <Button type="button" size="small" variant="secondary" onClick={onClose}>
            <Trans context="dialog-action">Close</Trans>
          </Button>
          <Button
            type="button"
            size="small"
            variant="primary"
            data-testid={`${testIdPrefix}-verified`}
            onClick={onVerified}
          >
            <Trans>I&apos;ve verified</Trans>
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
