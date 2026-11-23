import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import {
  useMasterAddress,
  useTradingWriteEntryAction,
  useWriteConfirmationHost,
} from "@sigla/account";
import {
  useAccountSummary,
  useQuickOrderActions,
  useResolvedTradingMode,
  useUserFees,
  type OrderConfirmation,
  type OrderSide,
  type PerpMarket,
  type QuickOrderTicket,
} from "@sigla/perps";
import { resolveQuickOrderVerdicts } from "@sigla/perps/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { useConfirmBeforeOrder, useMaxSlippageBps } from "@sigla/trade-settings";

import { useOrderReceiptPresenter } from "@/account/components/account-activity/useOrderReceiptPresenter";
import {
  useConfirmationWriteSurfaceWithHost,
  useWriteBlockNotifier,
} from "@/account/components/account-activity/useWriteSurfaceLifecycle";

interface UseQuickOrderSubmissionInput {
  readonly market: PerpMarket;
  readonly markPrice: string | undefined;
  readonly midPrice: string | undefined;
  readonly floatingAmount: string;
  readonly ticket: QuickOrderTicket | null;
  readonly onFloatingSubmitted: () => void;
  readonly onTicketSubmitted: () => void;
}

export function useQuickOrderSubmission({
  market,
  markPrice,
  midPrice,
  floatingAmount,
  ticket,
  onFloatingSubmitted,
  onTicketSubmitted,
}: UseQuickOrderSubmissionInput) {
  const { i18n } = useLingui();
  const entryAction = useTradingWriteEntryAction();
  const master = useMasterAddress();
  const account = useAccountSummary(master, ACTIVE_MARKET_DATA_DEMAND).data;
  const { leverage, marginMode, isAuthoritative } = useResolvedTradingMode(market, master);
  const userFees = useUserFees(master, ACTIVE_MARKET_DATA_DEMAND).data;
  const confirmation = useWriteConfirmationHost<OrderConfirmation>();
  const confirmBeforeOrder = useConfirmBeforeOrder();
  // 快捷下单发的也是「下单区市价单」，吃同一个用户滑点设置。
  const maxSlippageBps = useMaxSlippageBps();

  const context = {
    market,
    leverage,
    marginMode,
    isTradingModeAuthoritative: isAuthoritative,
    maxSlippageBps,
    ...(account ? { account } : {}),
    ...(midPrice !== undefined ? { mid: midPrice } : {}),
    ...(markPrice !== undefined ? { mark: markPrice } : {}),
    ...(userFees ? { feeRates: userFees } : {}),
  };
  // 浮动买 / 浮动卖 / 快捷票三处裁决由内核折叠（mark 与 mid 未齐 ⇒ 全不可下）。
  const verdicts = resolveQuickOrderVerdicts({ context, floatingAmount, ticket });
  // 一个按钮一个 action；三者与下单面板共用同一个折叠工厂 ⇒ 同一笔订单判断必然一致。
  const quickOrder = useQuickOrderActions({
    verdicts,
    confirmBeforeOrder,
    requestConfirmation: confirmation.request,
  });
  const actions = quickOrder.actions;
  // 回执由内核分类，壳只呈现（ADR-0187）；快捷单只有市价 / 限价 / 条件单，loading 恒「Order submitted」。
  const presenter = useOrderReceiptPresenter({
    phase: quickOrder.submissionPhase,
    loading: i18n._(msg`Order submitted`),
  });
  const presentation = useConfirmationWriteSurfaceWithHost<OrderConfirmation>(
    quickOrder.submissionPhase,
    confirmation,
  );
  const notifyBlock = useWriteBlockNotifier();

  const run = (which: keyof typeof actions, onAccepted: () => void): void => {
    // confirm 关闭时也可能落 unknown → 复用同一个弹窗展示，故先记下点击瞬间内核定稿的确认 view model。
    const attempted = verdicts[which];
    const attemptedConfirmation = attempted?.canSubmit === true ? attempted.confirmation : null;
    void presentation.run(actions[which], {
      present: presenter.present,
      attemptedPayloadOf: () => attemptedConfirmation,
      onClose: onAccepted,
    });
  };

  return {
    pendingConfirmation: presentation.pending,
    confirmState: presentation.state,
    isSubmitting: quickOrder.isPending,
    /** 从图表菜单开票据前的就绪闸：门未开时 run 之外的入口也要打开门 UI，不静默。 */
    ensureTradingReady: (): boolean => {
      void entryAction.run();
      if (entryAction.reason?.kind !== "gate") return true;
      notifyBlock(entryAction.reason);
      return false;
    },
    floatingBuyDisabled: actions.floatingBuy.disabled,
    floatingSellDisabled: actions.floatingSell.disabled,
    ticketCanSubmit: !actions.ticket.disabled,
    submitFloating: (side: OrderSide): void => {
      run(side === "buy" ? "floatingBuy" : "floatingSell", onFloatingSubmitted);
    },
    submitTicket: (): void => {
      run("ticket", onTicketSubmitted);
    },
    confirmPendingOrder: (): void => {
      presentation.confirm();
    },
    markVerified: presentation.markVerified,
    dismissConfirmation: presentation.dismiss,
  };
}
