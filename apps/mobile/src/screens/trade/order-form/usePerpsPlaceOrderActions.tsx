// perps 下单动作装配（SIGLA-500 从 OrderForm 抽出）—— 把「共享确认偏好 × 成品写动作 × 确认 sheet」
// 三件事收在一个 seam 里：门 / 确认 / in-flight / 真提交仍全在 `usePlaceOrderAction().run()`（ADR-0108），
// 本 hook 只负责决定**要不要确认**、呈现功能自持的确认 sheet（ADR-0233），并在 run() 落地后收起它。
//
// 确认判据取共享 `@sigla/trade-settings` 的 `confirmBeforeOrder`（默认 true），与 web 逐字同源：
// 关掉后普通下单直接提交，不再开确认 sheet。Chase 在 web perps 侧同样吃这个开关（只有现货 chase
// 例外），故这里不额外分叉订单类型。
import { useLingui } from "@lingui/react/macro";

import {
  usePlaceOrderAction,
  type OrderSide,
  type PerpsOrderTicketController,
  type PerpsPlaceOrderAction,
  type PerpsPlaceOrderConfirmPayload,
} from "@sigla/perps";
import { formatOrderFeedback } from "@sigla/perps/shell";
import { useConfirmBeforeOrder } from "@sigla/trade-settings";

import type { SubjectSheet } from "../../../ui";
import { useOrderConfirmationSheet, type OrderConfirmRequest } from "../useOrderConfirmationSheet";
import { useWriteReceiptPresenter, type WriteReceiptPresenter } from "../useWriteReceiptPresenter";

export type PerpsPlaceOrderRunOutcome = Awaited<ReturnType<PerpsPlaceOrderAction["run"]>>;

/** 确认 sheet 的主体：冻结的确认载荷 + 用户点「确认」的回接（结算口径见 `useOrderConfirmationSheet`）。 */
export type PerpsOrderConfirmRequest = OrderConfirmRequest<PerpsPlaceOrderConfirmPayload>;

export interface PerpsPlaceOrderActions {
  readonly placeOrder: Readonly<Record<OrderSide, PerpsPlaceOrderAction>>;
  /**
   * 点 Buy / Sell：跑成品写动作，落地后只在确认 sheet 真开过时收起它。返回本次结果
   * （重复点击被吞时为 undefined），供按钮按提交尝试聚焦 + 报原因。
   */
  readonly onSide: (side: OrderSide) => Promise<PerpsPlaceOrderRunOutcome | undefined>;
  /** 本面的写结果 presenter：门挡下提示与 verify 态提示也经它（ADR-0204 决策 4）。 */
  readonly presenter: WriteReceiptPresenter;
  /** 确认 sheet 的控制器，交给同一面里的 `<OrderConfirmSheet sheet>` 声明。 */
  readonly confirmSheet: SubjectSheet<PerpsOrderConfirmRequest, void>;
}

export function usePerpsPlaceOrderActions({
  ticket,
  interactionIdentity,
}: {
  readonly ticket: PerpsOrderTicketController;
  /** 票据身份（账户 × 市场）：变了 ⇒ 在场的确认作废，旧意图不得在新上下文里被确认提交。 */
  readonly interactionIdentity: string;
}): PerpsPlaceOrderActions {
  const { i18n } = useLingui();
  const confirmBeforeOrder = useConfirmBeforeOrder();
  const presenter = useWriteReceiptPresenter({ surface: "toast" });
  const { confirmSheet, requestConfirmation, runWithConfirmation } =
    useOrderConfirmationSheet<PerpsPlaceOrderConfirmPayload>({ interactionIdentity });

  const placeOrder: Readonly<Record<OrderSide, PerpsPlaceOrderAction>> = {
    buy: usePlaceOrderAction({
      ticket,
      side: "buy",
      confirmBeforeOrder,
      requestConfirmation,
    }),
    sell: usePlaceOrderAction({
      ticket,
      side: "sell",
      confirmBeforeOrder,
      requestConfirmation,
    }),
  };

  // 点 Buy/Sell = 跑成品写动作：门 / 确认 / in-flight / 真提交全在 run() 里（ADR-0108 决策 1）。
  // 回执由内核分类，壳只呈现（ADR-0187）。🔒 先交给 presenter 再收 sheet：它的调度器在 sheet 仍开着时订阅
  // idle 信号，结果等本 sheet 真正退出后才露面（SIGLA-623）。确认 sheet 无论处置都收：verify 态提示与锁落在
  // 表单上（`WriteVerifyNotice` + 内核未决写尝试）。
  const onSide = (side: OrderSide): Promise<PerpsPlaceOrderRunOutcome | undefined> =>
    runWithConfirmation(
      () => placeOrder[side].run(),
      (outcome) => {
        if (outcome.ran)
          presenter.present(outcome.result, formatOrderFeedback(outcome.result, i18n));
      },
    );

  return { placeOrder, onSide, presenter, confirmSheet };
}
