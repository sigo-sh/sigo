/** @sigla/spot/testing —— Spot context 测试摆设；生产下单写入只能走 controller intent。 */
import type { SpotOrderDraft } from "./application/order/SpotOrderAssessment";
import {
  createSpotOrderTicketTransitionContext,
  type SpotOrderTicketDispatchOutcome,
  type SpotOrderTicketIntent,
  type SpotOrderTicketTransitionContext,
} from "./application/order/spotOrderTicketReducer";
import {
  dispatchSpotOrderTicket,
  readSpotOrderTicketDraft,
  seedSpotOrderTicketDraft,
  subscribeSpotOrderTicketDraft,
  synchronizeSpotOrderTicketMarketDraft,
} from "./application/order/spotOrderTicketState";

export { resolveSpotOrderTicket } from "./application/order/resolveSpotOrderTicket";
export type { ResolveSpotOrderTicketInput } from "./application/order/resolveSpotOrderTicket";
export type { SpotOrderDraft } from "./application/order/SpotOrderAssessment";

/** `marketCoin` 省略即「未绑定市场」；给了值就等价于草稿已在该 spot market 上编辑过。 */
export function seedSpotOrderDraft(
  partial: Partial<SpotOrderDraft> = {},
  marketCoin?: string,
): void {
  seedSpotOrderTicketDraft(partial, marketCoin ?? null);
}

export const spotOrderDraftTestDriver = {
  read: readSpotOrderTicketDraft,
  dispatch: (
    intent: SpotOrderTicketIntent,
    context: SpotOrderTicketTransitionContext | null = null,
  ): SpotOrderTicketDispatchOutcome => dispatchSpotOrderTicket(intent, context),
  subscribe: subscribeSpotOrderTicketDraft,
  synchronizeMarket: synchronizeSpotOrderTicketMarketDraft,
  createContext: createSpotOrderTicketTransitionContext,
};

export { SpotOrderTicketRuntime } from "./application/order/ticket/SpotOrderTicketRuntime";
/** 提交编排真实现（ADR-0187）：壳测试摆写口桩（repo / runner），回执分类走真分类器。 */
export { createSpotTicketExecutor } from "./application/order/submitSpotTicket";

// —— 壳测试的 fake runtime（ADR-0323 §5）：绑到 `spotRuntimeSlot`，真 hook 跑假数据 ——
export { createTestSpotRuntime } from "./testing/createTestSpotRuntime";
export type {
  TestSpotFrame,
  TestSpotRuntime,
  TestSpotRuntimeOptions,
} from "./testing/createTestSpotRuntime";

// —— 实体 / VO 摆设：生产代码只 `import type`，测试经本门构造 ——
export { SpotMarket } from "./domain/entities/SpotMarket";
export { SpotBalance } from "./domain/entities/SpotBalance";
export { SpotFill } from "./domain/entities/SpotFill";
export { SpotHistoricalOrder } from "./domain/entities/SpotHistoricalOrder";
export { SpotOpenOrder } from "./domain/entities/SpotOpenOrder";
export { SpotRecentTrade } from "./domain/entities/SpotRecentTrade";
export { SpotTwapFill, SpotTwapOrder } from "./domain/entities/SpotTwapOrder";
export { SpotUsdcMarketIndex } from "./domain/valuation/SpotUsdcValuation";
export { toSpotSelectorEntry } from "./application/market-selector/spotSelectorEntry";
export {
  EMPTY_SPOT_MARKET_CAP_OVERRIDES,
  spotMarketCapDisplayOf,
} from "./domain/calculators/displayedSpotMarketCap";
export { projectSpotRecentTrades } from "./infrastructure/spotRecentTradeMapper";

// —— 进程级 store 的测试把手：摆活跃市场 / 收藏，断言导航写入 ——
export {
  activeSpotMarketStore,
  DEFAULT_SPOT_COIN,
  selectSpotMarket,
} from "./application/market/activeSpotMarketStore";
export { spotFavoritesStore } from "./headless/stores/spotFavorites";
/** Chase runner 注入口：壳测试用 `<SpotChaseRunnerContext.Provider value={替身 runner}>` 摆会话 / 断言终止。 */
export { SpotChaseRunnerContext } from "./headless/providers/spotChaseRunnerContext";
