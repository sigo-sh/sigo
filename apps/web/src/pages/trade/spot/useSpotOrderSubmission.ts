import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { useStore } from "zustand";

import {
  useSpotOrderTicketSelection,
  useSpotPlaceOrderAction,
  type SpotOrderReceipt,
  type SpotOrderTicketController,
  type SpotPlaceOrderAction,
  type SpotPlaceOrderConfirmPayload,
} from "@sigla/spot";
import { formatSpotOrderFeedback } from "@sigla/spot/shell";
import { useConfirmBeforeOrder } from "@sigla/trade-settings";
import { orderSubmittedMessage } from "@sigla/trading-kernel/headless";

import { useReceiptToastPresenter } from "@/account/components/account-activity/useOrderReceiptPresenter";
import { useConfirmationWriteSurface } from "@/account/components/account-activity/useWriteSurfaceLifecycle";

export function useSpotOrderSubmission(ticket: SpotOrderTicketController) {
  const { i18n } = useLingui();
  const { submissionPhase, isSubmitting, orderType } = useSpotOrderTicketSelection(
    ticket,
    (snapshot) => ({
      submissionPhase: snapshot.submissionPhase,
      isSubmitting: snapshot.isSubmitting,
      orderType: snapshot.fields.orderType,
    }),
  );
  const confirmBeforeOrder = useConfirmBeforeOrder();
  const presentation = useConfirmationWriteSurface<SpotPlaceOrderConfirmPayload>(submissionPhase);
  // 回执由内核分类，壳只呈现（ADR-0187）；loading toast 读票据快照的提交相位，文案按订单类型。
  const presenter = useReceiptToastPresenter<SpotOrderReceipt>(
    {
      phase: submissionPhase,
      // Chase 文案不在 SIGLA-1070 范围，保持原 loading。
      loading:
        orderType === "chase" ? i18n._(msg`Submitting…`) : orderSubmittedMessage(orderType, i18n),
    },
    formatSpotOrderFeedback,
  );

  const placeOrder: Readonly<Record<"buy" | "sell", SpotPlaceOrderAction>> = {
    buy: useSpotPlaceOrderAction({
      ticket,
      side: "buy",
      confirmBeforeOrder,
      requestConfirmation: presentation.requestConfirmation,
    }),
    sell: useSpotPlaceOrderAction({
      ticket,
      side: "sell",
      confirmBeforeOrder,
      requestConfirmation: presentation.requestConfirmation,
    }),
  };

  // verify 态（ADR-0204 修订）：票据写目标结果不明时提交锁死，解除只走显式重查或「我已核实」。
  const isRecovering = useStore(ticket.runtime.recoveryStatus, (state) => state.isPending);
  // 🔴 只回读原 cloid，永不重发；得出结论即走受理收尾（清草稿）。`withheld` = 无可重查，不呈现。
  const recover = (side: "buy" | "sell"): void => {
    if (isRecovering) return;
    void ticket.runtime.recoverUnknownOrder(side).then((outcome) => {
      if (outcome.status !== "withheld") presenter.present(outcome);
    });
  };

  // confirm 关闭时也可能落 unknown → 复用同一个弹窗展示内核随结果带回的本次尝试载荷。
  const run = (side: "buy" | "sell") =>
    presentation.run(placeOrder[side], {
      present: presenter.present,
      attemptedPayloadOf: (result) => result.attempt,
    });

  return {
    placeOrder,
    isSubmitting,
    isRecovering,
    recover,
    pending: presentation.pending,
    confirmState: presentation.state,
    run,
    confirm: presentation.confirm,
    markVerified: presentation.markVerified,
    dismiss: presentation.dismiss,
  };
}
