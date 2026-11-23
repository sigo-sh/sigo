// 下单草稿的市场归属（SIGLA-491）+ Limit 面 Price 自动预填 mid（SIGLA-1105）。
// 草稿是模块级单例，切市场时必须原子作废旧市场的价 / 量，否则 PURR/USDC 的 0.30 会带进
// HYPE/USDC，数量还会按新市场的 szDecimals 被重新解释。
// 预填的来源追踪（同市场只吃首个 mid / 用户值不被覆盖 / 自动值跟市场走）与 perps 共用
// kernel `synchronizeOrderTicketPriceDefault`；spot 只提供市场身份键、Limit 判定与 tick 量化。
import {
  priceSourceAfterOrderTicketIntent,
  synchronizeOrderTicketPriceDefault,
  type OrderTicketPriceDefaultPolicy,
  type OrderTicketPriceDefaultState,
  type OrderTicketPriceSource,
} from "@sigla/trading-kernel";

import type { SpotMarket } from "../../domain/entities/SpotMarket";
import type { SpotOrderDraft } from "./SpotOrderAssessment";
import {
  resetSpotOrderTicketForMarket,
  spotOrderTypeWantsDefaultPrice,
  type SpotOrderTicketIntent,
  type SpotOrderTicketTransitionContext,
} from "./spotOrderTicketReducer";

/** `marketCoin` 为 null 表示草稿尚未绑定任何市场（进程首帧 / 测试摆设）。 */
export type SpotOrderTicketEditingState = OrderTicketPriceDefaultState<SpotOrderDraft>;

export interface SpotOrderTicketMarketInput {
  readonly market: SpotMarket;
  /** 与 Mid 按钮同源（`SpotAssetCtx.midPx`）；未到则 Limit 面保持空、首次到达再填。 */
  readonly mid?: string;
}

const SPOT_PRICE_DEFAULT: OrderTicketPriceDefaultPolicy<SpotOrderDraft> = {
  wantsDefaultPrice: (draft) => spotOrderTypeWantsDefaultPrice(draft.orderType),
  resetForMarket: resetSpotOrderTicketForMarket,
};

/** 把行情归约到草稿；无变化返回原 state 引用，换市场即重置。 */
export function synchronizeSpotOrderTicketMarket(
  state: SpotOrderTicketEditingState,
  input: SpotOrderTicketMarketInput,
): SpotOrderTicketEditingState {
  const { market } = input;
  return synchronizeOrderTicketPriceDefault(SPOT_PRICE_DEFAULT, state, {
    // 归属键取 `wsCoin`（HL 的 `@index` / 规范 pair），与 spot 全链路的市场身份一致。
    marketCoin: market.wsCoin,
    ...(input.mid !== undefined ? { mid: input.mid } : {}),
    // 与 Mid 按钮同一个门：回填值 = 签掉的值（ADR-0134 决策 1）。
    quantize: (mid, draft) => market.roundToValidTick(mid, draft.side),
  });
}

/** 用户 intent 与「切入 Limit 时 reducer 自动回填 mid」共用同一来源追踪。 */
export function priceSourceAfterSpotOrderTicketIntent(input: {
  readonly current: SpotOrderTicketEditingState;
  readonly nextDraft: SpotOrderDraft;
  readonly intent: SpotOrderTicketIntent;
  readonly context: SpotOrderTicketTransitionContext | null;
}): OrderTicketPriceSource {
  return priceSourceAfterOrderTicketIntent({
    current: input.current,
    nextDraft: input.nextDraft,
    intent: input.intent,
    automaticMarketCoin: input.context?.size.market.wsCoin ?? null,
  });
}
