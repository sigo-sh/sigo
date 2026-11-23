/**
 * 挂单表行内 Cancel：三类行（perps / spot / outcome）同一颗纯文字钮、同一句进行中文案。
 * 三类行同一条反馈通道 `useCancelOrderFeedback`（门挡下不出 toast，见 `writeFeedback`）；
 * spot / outcome 行用 `WriteActionCancelButton`——动作自己持有 mutation，因此有 pending 与结果
 * 反馈（此前是 fire-and-forget，SIGLA-448 / SIGLA-449），文案与通道仍归壳。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import type { TradingWriteAction } from "@sigla/account";
import { FlatButton } from "@sigla/uikit/ui/flat";

import { useCancelOrderFeedback } from "@/account/components/account-activity/cancelModifyFeedback";

/** 行内 Cancel：稿是纯文字钮（muted · 400 · hover 变 primary · 无底）。 */
const ROW_CANCEL_CLASS = "text-muted-foreground hover:text-primary h-auto p-0 hover:bg-transparent";

export function RowCancelButton({
  disabled,
  pending,
  onCancel,
}: {
  readonly disabled: boolean;
  readonly pending: boolean;
  readonly onCancel: () => void;
}): JSX.Element {
  return (
    <FlatButton
      variant="ghost"
      size="small"
      className={ROW_CANCEL_CLASS}
      data-testid="order-cancel-btn"
      disabled={disabled}
      onClick={onCancel}
    >
      {pending ? <Trans>Canceling…</Trans> : <Trans>Cancel</Trans>}
    </FlatButton>
  );
}

/** spot / outcome 行的 Cancel：撤单成品动作 + 共享撤单反馈。 */
export function WriteActionCancelButton({
  action,
  extraDisabled = false,
}: {
  readonly action: TradingWriteAction<void, unknown>;
  /** 该行有在途改单时一并禁用（改单是撤旧挂新，并发撤单会撞）。 */
  readonly extraDisabled?: boolean;
}): JSX.Element {
  const { submitCancelOrder } = useCancelOrderFeedback();
  return (
    <RowCancelButton
      disabled={action.disabled || extraDisabled}
      pending={action.isPending}
      onCancel={() => {
        void submitCancelOrder(action);
      }}
    />
  );
}
