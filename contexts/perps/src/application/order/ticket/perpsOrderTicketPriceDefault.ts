import {
  priceSourceAfterOrderTicketIntent,
  synchronizeOrderTicketPriceDefault,
  type OrderTicketPriceDefaultPolicy,
  type OrderTicketPriceDefaultState,
  type OrderTicketPriceSource,
} from "@sigla/trading-kernel";

import { needsLimitPrice } from "../../../domain/calculators/orderDraftSelectors";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { OrderDraft } from "../../../domain/value-objects/orderDraftTypes";
import {
  resetPerpsOrderTicketForMarket,
  type PerpsOrderTicketIntent,
  type PerpsOrderTicketTransitionContext,
} from "./perpsOrderTicketReducer";

export type PerpsOrderTicketPriceSource = OrderTicketPriceSource;

export type PerpsOrderTicketEditingState = OrderTicketPriceDefaultState<OrderDraft>;

export interface PerpsOrderTicketMarketInput {
  readonly market: PerpMarket;
  readonly mid?: string;
}

const PERPS_PRICE_DEFAULT: OrderTicketPriceDefaultPolicy<OrderDraft> = {
  wantsDefaultPrice: (draft) => needsLimitPrice(draft.tab),
  resetForMarket: resetPerpsOrderTicketForMarket,
};

/** 将行情输入归约到 Order Ticket 草稿；同市场只消费第一个可用 mid。 */
export function synchronizePerpsOrderTicketMarket(
  state: PerpsOrderTicketEditingState,
  input: PerpsOrderTicketMarketInput,
): PerpsOrderTicketEditingState {
  const { market } = input;
  return synchronizeOrderTicketPriceDefault(PERPS_PRICE_DEFAULT, state, {
    marketCoin: market.coin,
    ...(input.mid !== undefined ? { mid: input.mid } : {}),
    quantize: (mid, draft) => market.roundToValidTick(mid, draft.side),
  });
}

/** 用户 intent 与自动切入限价 intent 共用同一来源追踪，防止后续行情覆盖用户值。 */
export function priceSourceAfterPerpsOrderTicketIntent(input: {
  readonly current: PerpsOrderTicketEditingState;
  readonly nextDraft: OrderDraft;
  readonly intent: PerpsOrderTicketIntent;
  readonly context: PerpsOrderTicketTransitionContext | null;
}): PerpsOrderTicketPriceSource {
  return priceSourceAfterOrderTicketIntent({
    current: input.current,
    nextDraft: input.nextDraft,
    intent: input.intent,
    automaticMarketCoin: input.context?.size.market.coin ?? null,
  });
}
