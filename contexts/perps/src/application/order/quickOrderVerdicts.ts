/**
 * 快捷下单三处按钮（浮动买 / 浮动卖 / 快捷票）的裁决汇总：纯参数入、纯值出，经 `/shell` 给壳。
 * 单笔裁决本体在 `ticket/quickOrder.ts`；本模块不在 ticket 公开面棘轮口径内（展示投影，见 `0107-order-ticket-controller-as-trading-context-order-interface` A1）。
 */
import type { OrderSide } from "../../domain/value-objects/orderDraftTypes";
import {
  resolveQuickOrderTicketTab,
  resolveQuickOrderVerdict,
  type QuickOrderTicket,
  type QuickOrderVerdict,
  type ResolveQuickOrderVerdictInput,
} from "./ticket/quickOrder";

/** 快捷下单裁决的公共上下文（市场 / 杠杆 / 账户 / 价格 / 费率），与主下单面同口径。 */
export type QuickOrderVerdictContext = Omit<
  ResolveQuickOrderVerdictInput,
  "side" | "tab" | "sizeInput" | "price" | "triggerPrice"
>;

export interface QuickOrderVerdictsInput {
  readonly context: QuickOrderVerdictContext;
  /** 浮动快捷条的数量框。 */
  readonly floatingAmount: string;
  /** 已展开的快捷票（limit / trigger）；未展开 ⇒ null。 */
  readonly ticket: QuickOrderTicket | null;
}

export interface QuickOrderVerdicts {
  readonly floatingBuy: QuickOrderVerdict | null;
  readonly floatingSell: QuickOrderVerdict | null;
  readonly ticket: QuickOrderVerdict | null;
}

/**
 * 快捷下单三处按钮的裁决（浮动买 / 浮动卖 / 快捷票）：mark 与 mid 未齐 ⇒ 全为 null（不可下）；
 * 快捷票按 mark 定 trigger 子类型，判不出 ⇒ null。
 */
export function resolveQuickOrderVerdicts({
  context,
  floatingAmount,
  ticket,
}: QuickOrderVerdictsInput): QuickOrderVerdicts {
  const marketAvailable = context.mark !== undefined && context.mid !== undefined;
  const ticketTab = ticket ? resolveQuickOrderTicketTab(ticket, context.mark) : null;
  const floating = (side: OrderSide): QuickOrderVerdict | null =>
    marketAvailable
      ? resolveQuickOrderVerdict({
          ...context,
          side,
          tab: "market",
          sizeInput: floatingAmount,
          price: "",
          triggerPrice: "",
        })
      : null;
  return {
    floatingBuy: floating("buy"),
    floatingSell: floating("sell"),
    ticket:
      marketAvailable && ticket && ticketTab
        ? resolveQuickOrderVerdict({
            ...context,
            side: ticket.side,
            tab: ticketTab,
            sizeInput: ticket.amount,
            price: ticket.price,
            triggerPrice: ticket.triggerPrice,
          })
        : null,
  };
}
