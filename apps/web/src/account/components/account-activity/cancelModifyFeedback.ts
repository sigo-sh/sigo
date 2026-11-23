/**
 * 撤单 / 改单写动作的 web toast 落地。回执与拒单文案表归 context `headless/`（ADR-0331 §1）；
 * 本文件只留依赖 web 渲染件（uikit `submitToast`、`runWithWriteFeedback`）的接线。
 */
import type { I18n, MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import type { TradingWriteAction, WriteRunOutcome } from "@sigla/account";
import type { ModifyOrderOutcome } from "@sigla/perps";
import {
  ALL_ORDERS_CANCELED,
  CANCELING_ALL_ORDERS,
  CANCELING_ORDER,
  formatWriteError,
  ORDER_CANCELED,
} from "@sigla/trading-kernel/headless";
import type { SubmitToastResolution } from "@sigla/uikit/ui/submit-toast";

import { runWithWriteFeedback } from "./writeFeedback";

/**
 * 改单写终态 → toast 落地（SIGLA-514）。与 Trading Mode 同一条三态口径，文案专用于改单：
 * - accepted：HL 已受理，权威挂单会以新 oid 回读改后单。
 * - rejected：确定没生效，原样透出 HL 可操作原因。
 * - unknown：**可能已生效**——只说「没能确认」并指向权威表，刻意不提示重试；
 *   同一 oid 的重发由 action 的 `isAwaitingConfirmation` 挡着。
 */
export function resolveModifyOrderToast(
  outcome: ModifyOrderOutcome,
  i18n: I18n,
  copy: { readonly success: string; readonly failure: MessageDescriptor },
): SubmitToastResolution {
  if (outcome.kind === "accepted") return { tone: "success", message: copy.success };
  if (outcome.kind === "rejected") {
    return { tone: "error", message: formatWriteError(outcome.message, i18n, copy.failure) };
  }
  return {
    tone: "warning",
    message: i18n._(
      msg`We couldn't confirm this modification. Check Open Orders or Order History for the final state.`,
    ),
  };
}

type CancelSubmit = <TResult, TReason>(
  action: Pick<TradingWriteAction<TResult, TReason>, "disabled" | "reason" | "run">,
) => Promise<WriteRunOutcome<TResult, TReason> | undefined>;

interface CancelOrderFeedback {
  submitCancelOrder: CancelSubmit;
  submitCancelAllOrders: CancelSubmit;
}

/** 单笔/批量撤单共享同一套 toast 生命周期，避免各入口反馈漂移；门挡下不出 toast（见 `writeFeedback`）。 */
export function useCancelOrderFeedback(): CancelOrderFeedback {
  const { i18n } = useLingui();

  return {
    submitCancelOrder: (action) =>
      runWithWriteFeedback(action, {
        loading: i18n._(CANCELING_ORDER),
        success: i18n._(ORDER_CANCELED),
        error: (error) => formatWriteError(error, i18n, msg`Unexpected error canceling order`),
      }),
    submitCancelAllOrders: (action) =>
      runWithWriteFeedback(action, {
        loading: i18n._(CANCELING_ALL_ORDERS),
        success: i18n._(ALL_ORDERS_CANCELED),
        error: (error) => formatWriteError(error, i18n, msg`Unexpected error canceling orders`),
      }),
  };
}
