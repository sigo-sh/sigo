import { useStore } from "zustand";

import { orderTicketState } from "../../application/order/ticket/orderTicketState";
import {
  synchronizePerpsOrderTicketMarket,
  type PerpsOrderTicketMarketInput,
} from "../../application/order/ticket/perpsOrderTicketPriceDefault";

export {
  dispatchOrderTicket,
  readOrderTicketDraft,
  seedOrderTicketDraft,
  subscribeOrderTicketDraft,
  synchronizeOrderTicketMarket,
  bindPerpsOrderTicketPreferences,
  type PerpsOrderTicketPreferencesPort,
} from "../../application/order/ticket/orderTicketState";

/** 兼容测试读适配；生产草稿和编辑只有运行时的一份状态。 */
export function useOrderTicketDraft(input: PerpsOrderTicketMarketInput) {
  return synchronizePerpsOrderTicketMarket(useStore(orderTicketState), input).draft;
}
