/**
 * @sigla/perps/testing — perps context 的测试替身出口（子路径，仅测试引用，不进生产 bundle）。
 *
 * entity/投影工厂，建在 `@sigla/shared-kernel/testing` 之上（守 shared-kernel ← context
 * 依赖方向：context 专属 entity 工厂不得上浮到 shared-kernel）。见 ADR-0051。
 */
import type { InfoClient } from "@nktkas/hyperliquid";

import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import type { PerpsOrderTicketMarketInput } from "./application/order/ticket/perpsOrderTicketPriceDefault";
import {
  createPerpsOrderTicketTransitionContext,
  type PerpsOrderTicketContextInput,
  type PerpsOrderTicketDispatchOutcome,
  type PerpsOrderTicketIntent,
  type PerpsOrderTicketTransitionContext,
} from "./application/order/ticket/perpsOrderTicketReducer";
import { Position, type PositionFields } from "./domain/entities/Position";
import type { OrderDraft } from "./domain/value-objects/orderDraftTypes";
import type { PerpsRuntimeDeps } from "./headless/providers/perpsRuntime";
import {
  dispatchOrderTicket,
  readOrderTicketDraft,
  seedOrderTicketDraft,
  subscribeOrderTicketDraft,
  synchronizeOrderTicketMarket,
  useOrderTicketDraft,
} from "./headless/stores/orderTicketStore";

export { resolveOrderTicket } from "./application/order/ticket/resolveOrderTicket";
/** 壳测试的下单写口替身（ADR-0187）：捕获票据产出的命令 vars、回喂回执；成品动作其余步骤照旧。 */
export { PerpsOrderSubmissionStubContext } from "./headless/hooks/order/orderSubmissionStub";
export type { PerpsOrderSubmissionStub } from "./headless/hooks/order/orderSubmissionStub";
export type { PerpsOrderReceipt } from "./application/order/submit/orderFeedback";
/** 壳确认页渲染测试用：从写侧 intent 造确认 view model（生产路径由 ticket 裁决发布）。 */
export { summarizeOrderConfirmation } from "./domain/calculators/orderConfirmationSummary";
export type { ResolvePerpsOrderTicketInput } from "./application/order/ticket/resolveOrderTicket";
export type { OrderDraft } from "./domain/value-objects/orderDraftTypes";

/** 造 Position entity；默认多头 BTC、10x cross，按用例覆写。 */
export function makePosition(overrides: Partial<PositionFields> = {}): Position {
  return new Position({
    coin: "BTC",
    signedSize: "1",
    entryPrice: "60000",
    leverage: 10,
    marginMode: "cross",
    ...overrides,
  });
}

/** 仅测试摆设 Perps 下单草稿；生产只能通过 `dispatch(intent)` 写入。 */
export function seedOrderDraft(partial: Partial<OrderDraft> = {}, marketCoin?: string): void {
  seedOrderTicketDraft(partial, marketCoin);
}

/** 壳层 adapter 测试专用：消费与生产 controller 相同的首帧 market-scoped 投影。 */
export function useOrderDraftForMarket(input: PerpsOrderTicketMarketInput): OrderDraft {
  return useOrderTicketDraft(input);
}

/** 测试专用 driver；允许壳测试摆场景与验证 emission，生产写入仍只能走 controller。 */
export const orderDraftTestDriver = {
  read: readOrderTicketDraft,
  dispatch: (
    intent: PerpsOrderTicketIntent,
    context: PerpsOrderTicketTransitionContext | null = null,
  ): PerpsOrderTicketDispatchOutcome => dispatchOrderTicket(intent, context),
  subscribe: subscribeOrderTicketDraft,
  synchronizeMarket: synchronizeOrderTicketMarket,
  createContext: (input: PerpsOrderTicketContextInput): PerpsOrderTicketTransitionContext =>
    createPerpsOrderTicketTransitionContext(input),
};

export { PerpsOrderTicketRuntime } from "./application/order/ticket/PerpsOrderTicketRuntime";
/** Chase runner 注入口（同 spot 先例）：壳测试用 `<PerpsChaseRunnerContext.Provider value={替身 runner}>` 摆会话 / 断言终止。 */
export { ChaseRunnerContext as PerpsChaseRunnerContext } from "./headless/providers/chaseRunnerContext";

/**
 * 壳组件测试用的 `PerpsRuntimeProvider` 假依赖：realtime 三件套走 `FakeSubscriptionClient`
 * （真 transport，`freshnessOf` 等装配期调用照常可用），`infoClient` 为空壳——用到 REST 的用例按需覆写。
 */
export function createFakePerpsRuntimeDeps(
  overrides: Partial<PerpsRuntimeDeps> = {},
): PerpsRuntimeDeps {
  return {
    infoClient: {} as InfoClient,
    ...new FakeSubscriptionClient().realtime(),
    network: "testnet",
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
    ...overrides,
  };
}

// —— fake runtime（ADR-0323 §5）：壳测试绑到 `perpsRuntimeSlot`，真 hook 跑在摆设上 ——
export {
  createTestPerpsRuntime,
  type TestPerpMarketSeed,
  type TestPerpsFrame,
  type TestPerpsRuntime,
  type TestPerpsRuntimeOptions,
} from "./testing/createTestPerpsRuntime";
/** 账户实体 → `clearinghouseState` wire：壳测试用实体摆持仓，经 fake runtime 的真读 hook 读回。 */
export { clearinghouseStateWireOf } from "./testing/clearinghouseStateWire";
/** HL 写路径异常替身：`exchange.*` 替身 reject 用（明确拒绝 vs 结果不明）。 */
export { hlRejectError, hlTransportError } from "./testing/hlExchangeErrors";

// —— 读模型实体 / DTO 工厂 / 纯投影：测试构造摆设与断言期望值用（生产代码走 `.` 门 hook / `/shell` / `/server`）——
export { AccountSummary } from "./domain/entities/AccountSummary";
export { ChaseOrder } from "./domain/entities/ChaseOrder";
export { Fill, fillFromUserFill } from "./domain/entities/Fill";
export { fundingEventFromDto } from "./domain/entities/FundingEvent";
export { HistoricalOrder, historicalOrderFromEntry } from "./domain/entities/HistoricalOrder";
export { AttachedTpslLeg, Order, orderFromOpenOrder } from "./domain/entities/Order";
export { PerpMarket } from "./domain/entities/PerpMarket";
export { Position } from "./domain/entities/Position";
export { TradeCapacity } from "./domain/entities/TradeCapacity";
export { tickerFromAssetCtx } from "./domain/entities/Ticker";
export { twapOrderFromActive, twapOrderFromHistoryEntry } from "./domain/entities/TwapOrder";
export { projectDailyUserVolumeHistory } from "./domain/entities/DailyUserVolume";
export { projectUserFeeOverview } from "./domain/entities/UserFeeOverview";
export { projectUserFeeTiers } from "./domain/entities/UserFeeTiers";
export { MarginService } from "./application/margin/MarginService";
// 进程级 active-market store 的测试把手（同 spot 先例）：摆活跃市场、断言导航写入。
export {
  activeMarketStore as activePerpMarketStore,
  DEFAULT_PERP_COIN,
  selectMarket as selectPerpMarket,
} from "./application/market/activeMarketStore";
export { toPerpSelectorEntry } from "./application/market-selector/perpSelectorEntry";
export { prepareOpenOrderModify } from "./application/order/modify/prepareOpenOrderModify";
export { buildPositionShareSnapshot } from "./application/position/positionShareSnapshot";
export { projectVisiblePositions } from "./application/position/positionsSelectors";
export { encodeChaseCloid, resolveChaseBoundary } from "@sigla/trading-kernel";
