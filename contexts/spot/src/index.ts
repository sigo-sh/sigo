// @sigla/spot — Spot Trading context。Published Language 见 ./CONTEXT.md。
// 与 Perps 并列;自带 SpotMarket(MAX_SPOT_DECIMALS=8),不复用 PerpMarket。
//
// 出口纪律（ADR-0049）：**纯 headless 内核 —— 单一 `.` 门 = 唯一 Published Language**。只发布
// domain/application 纯函数与类型 + `headless/`（仅 react + 中立库）的 hook/store/provider，
// **传递闭包零 web UI 栈**（@sigla/uikit / react-dom / @sigla/widgets / lucide / charting-library）。
// web JSX View 已回 apps/web/src/app/trade/spot；native View 在 apps/mobile。两壳只消费本门。
// headless-purity 探针强制本门纯净（context import 零 UI 栈）。
export type { SpotMarket } from "./domain/entities/SpotMarket";
export type { SpotMarketFields } from "./domain/entities/SpotMarket";
export type {
  SpotTokenEvmContract,
  SpotTokenMetadata,
} from "./infrastructure/catalog/spotMetadataDto";
export type { SpotTicker } from "./domain/entities/SpotTicker";
export type { SpotTickerFields } from "./domain/entities/SpotTicker";
export type { SpotSpreadMetrics } from "./domain/entities/SpotOrderBookProjection";
export type { SpotAssetCtx } from "./domain/SpotAssetCtx";
export type {
  SpotUsdcMarketIndex,
  SpotUsdcMarketTopology,
  SpotUsdcValuation,
} from "./domain/valuation/SpotUsdcValuation";
export type { SpotTokenDirectory } from "./domain/SpotTokenDirectory";
export type { SpotMarketDirectoryRow, SpotTokenDirectoryRow } from "./domain/SpotTokenDirectory";
export type { SpotOpenOrder } from "./domain/entities/SpotOpenOrder";
export type { SpotOpenOrderFields, SpotOpenOrderTif } from "./domain/entities/SpotOpenOrder";
// inline 改单计划（一格编辑 → HL modify order body：ready/noop/blocked，经 `useModifySpotOrderActions().prepare`）
// + 终态三态类型（SIGLA-1238）。
export type {
  PrepareSpotOpenOrderModifyInput,
  SpotModifyOrder,
  SpotOpenOrderModifyField,
  SpotOpenOrderModifyPlan,
} from "./application/order/modify/prepareSpotOpenOrderModify";
export type { SpotModifyOrderOutcome } from "./application/order/modify/spotModifyOrderOutcome";
export type { SpotLendingSupplyMetadata } from "./domain/account/SpotAccountState";
export type {
  SpotBalance,
  SpotBalanceFields,
  SpotPnlBlankContext,
} from "./domain/entities/SpotBalance";
export type { SpotBalanceRow, SpotBalanceRowsInput } from "./application/balance/spotBalanceRows";
export { useSpotBalanceRows } from "./headless/hooks/balance/useSpotBalanceRows";
export type { SpotShareSnapshotsInput } from "./application/balance/spotShareSnapshot";
export type {
  SpotShareSnapshot,
  SpotShareSnapshotInput,
  SpotShareTone,
} from "./application/balance/spotShareSnapshot";
export type { SpotHistoricalOrder } from "./domain/entities/SpotHistoricalOrder";
export type { SpotHistoricalOrderFields } from "./domain/entities/SpotHistoricalOrder";
export type { SpotRecentTrade } from "./domain/entities/SpotRecentTrade";
export type { SpotRecentTradeFields } from "./domain/entities/SpotRecentTrade";
export type { SpotFill } from "./domain/entities/SpotFill";
export type { SpotFillFields } from "./domain/entities/SpotFill";
export type {
  SpotScaleLadder,
  SpotScaleLadderInput,
  SpotScaleSuborder,
} from "./domain/calculators/spotScaleLadder";
export type { SpotTwapFill, SpotTwapOrder } from "./domain/entities/SpotTwapOrder";
export type { SpotTwapOrderFields, SpotTwapStatus } from "./domain/entities/SpotTwapOrder";
// —— Stablecoin Swap（SIGLA-1013）：白名单 × spotMeta 推导配对 + 下单参数 / 到手 / 手续费（成交分类收进回执，见下）——
export type {
  StablecoinSwapBlocker,
  StablecoinSwapOrder,
  StablecoinSwapQuote,
  StablecoinSwapRoute,
  StablecoinSwapTokenOption,
} from "./domain/calculators/stablecoinSwap";
export type {
  PortfolioMarginDebt,
  PortfolioMarginRepayAmountInput,
  PortfolioMarginRepayBlocker,
  PortfolioMarginRepayOrderIntent,
  PortfolioMarginRepayQuote,
  PortfolioMarginRepayRoute,
  PortfolioMarginSellOption,
  QuotePortfolioMarginRepayInput,
} from "./domain/calculators/portfolioMarginRepay";
export { usePortfolioMarginRepay } from "./headless/actions/usePortfolioMarginRepay";
export type {
  PortfolioMarginRepayActionBlocker,
  PortfolioMarginRepayController,
  UsePortfolioMarginRepayInput,
} from "./headless/actions/usePortfolioMarginRepay";
export { useStablecoinSwap } from "./headless/actions/useStablecoinSwap";
export type {
  StablecoinSwapActionBlocker,
  StablecoinSwapController,
  UseStablecoinSwapInput,
} from "./headless/actions/useStablecoinSwap";
// Swap 与 PM 还款共用的交易写回执（ADR-0311）：code 闭合集，壳 `Record<code, 文案>` 穷尽映射。
export type {
  SpotPortfolioMarginRepayReceipt,
  SpotStablecoinSwapReceipt,
  StablecoinSwapFeedbackCode,
} from "./application/swap/stablecoinSwapReceipt";
// —— application：下单评估 / 反馈分类（web View 装配下单表单所需）——
export type {
  SpotOrderTypeTab,
  SpotOrderBlocker,
  SpotOrderIssueField,
} from "./application/order/SpotOrderAssessment";
// 下单提交回执（ADR-0187）：内核分类，壳按 code 穷尽映射文案、按 effect 调账户命令。
export type {
  SpotOrderFeedbackCode,
  SpotOrderReceipt,
} from "./application/order/spotOrderFeedback";
export type { SpotOrderTicketIntent } from "./application/order/spotOrderTicketReducer";
export type {
  SpotOrderConfirmationFee,
  SpotOrderConfirmationFeeRates,
  SpotOrderConfirmationFeeTier,
  SpotOrderConfirmationTif,
} from "./domain/calculators/spotOrderFee";
export type {
  SpotOrderConfirmation,
  SpotOrderConfirmationOrder,
} from "./domain/calculators/spotOrderConfirmation";
export type {
  SpotOrderTicketBlocker,
  SpotOrderTicketFields,
  SpotOrderTicketFooter,
  SpotOrderTicketVars,
  SpotSideVerdict,
} from "./application/order/resolveSpotOrderTicket";
export type { ActiveSpotMarketState } from "./application/market/activeSpotMarketStore";
export type { ResolvedSpotMarketLocator } from "./application/market/spotMarketLocator";
export {
  useResolvedSpotMarketLocator,
  useSpotFavoriteMarkets,
  useSpotQuoteLabels,
  useSpotUsdcTradeLocatorOf,
  type SpotFavoriteMarket,
} from "./headless/hooks/market-identity/useSpotMarketReadModels";
export { useActiveSpotMarketIdentity } from "./headless/hooks/market-identity/useActiveSpotMarketIdentity";
// —— infrastructure：交易仓储契约类型（下单表单 TIF）——
export type {
  PlaceSpotOrderResult,
  PlaceSpotScaleResult,
  PlaceSpotTwapResult,
  TimeInForce,
} from "./infrastructure/SpotExchangeRepository";
// —— headless hooks ——
export { useSpotMarkets } from "./headless/hooks/market-data/useSpotMarkets";
export {
  useSpotCtxsFrame,
  useSpotMarketsAndCtxs,
} from "./headless/hooks/market-data/useSpotMarketsAndCtxs";
// —— 选择器 spot entries（ADR-0179）：spot 实现 `@sigla/market-selector` 的 Selector Entry 端口 ——
export type {
  SpotSelectorEntry,
  SpotSelectorInputs,
  SpotSelectorSource,
  SpotSelectorTicker,
} from "./application/market-selector/spotSelectorEntry";
export {
  useSpotSelectorEntries,
  type SpotSelectorEntries,
} from "./headless/hooks/market-selector/useSpotSelectorEntries";
export { useSpotTokenSymbolByIndex } from "./headless/hooks/market-selector/useSpotTokenSymbolByIndex";
// 选择器现货市值展示口径：覆盖 → 隐藏名单 → 1e11 上限（官方 CoinSelector 同口径）。
export { useSpotMarketCapDisplay } from "./headless/hooks/market-selector/useSpotMarketCapOverrides";
export type { SpotMarketCapDisplay } from "./domain/calculators/displayedSpotMarketCap";
// —— 余额读：按切片订阅，不发巨型对象（ADR-0129 决策 4）——
export { useSpotBalanceList } from "./headless/hooks/balance/useSpotBalanceList";
export { useSpotAccountMargin } from "./headless/hooks/balance/useSpotAccountMargin";
export { useSpotLendingSupplies } from "./headless/hooks/balance/useSpotLendingSupplies";
export { useHyperEvmGasBalance } from "./headless/hooks/balance/useHyperEvmGasBalance";
export { useHyperEvmGasBalanceState } from "./headless/hooks/balance/useHyperEvmGasBalanceState";
export type { HyperEvmGasBalanceState } from "./headless/hooks/balance/useHyperEvmGasBalanceState";
export { useSpotBorrowLendTokens } from "./headless/hooks/balance/useSpotBorrowLendTokens";
export {
  useRefreshSpotAccount,
  useRefreshSpotAccounts,
} from "./headless/hooks/balance/useSpotAccountActions";
export { useSpotTokenDirectory } from "./headless/hooks/market-data/useSpotTokenDirectory";
export {
  useSpotBalanceMarkPx,
  useSpotMarkPx,
  useSpotUsdcValuation,
  useSpotValuationPx,
} from "./headless/hooks/market-data/useSpotUsdcValuation";
export { useSpotEarnBalance } from "./headless/hooks/balance/useSpotEarnBalance";
export type { SpotEarnBalanceQueryState } from "./headless/hooks/balance/useSpotEarnBalance";
export { useSpotEarnSummary } from "./headless/hooks/balance/useSpotEarnSummary";
export type { SpotEarnSummaryQueryState } from "./headless/hooks/balance/useSpotEarnSummary";
export { useSpotAssetCtx, useSpotTicker } from "./headless/hooks/market-data/useSpotAssetCtx";
// 行情新鲜度读口（ADR-0324，SIG-182）：只读不 retain，壳据此渲染 stale / lost。
export {
  useSpotAssetCtxFreshness,
  useSpotAssetCtxsFreshness,
} from "./headless/hooks/market-data/useSpotMarketDataFreshness";
export { useSpotOrderBookPriceFormatterState } from "./headless/hooks/market-data/useSpotOrderBookPriceFormatterState";
// 头部 24h High/Low（从 candle 派生，SpotTicker/ctx 不含）。
export { useSpot24hHighLow } from "./headless/hooks/market-data/useSpot24hHighLow";
// 头部「More Info」项目方外链组（写死表优先，tokenAnnotation 未文档化兜底，SIGLA-1268）。
export { useSpotTokenLinks } from "./headless/hooks/market-data/useSpotTokenLinks";
export { useSpotBbo, useSpotSpread } from "./headless/hooks/market-data/useSpotBbo";
// `useSpotExchangeRepo` **不出门**（ADR-0108 决策 7）：原始写面只归本 context 自己持有。
export { useSpotMid } from "./headless/hooks/market-data/useSpotMid";
export { useSpotOpenOrders } from "./headless/hooks/order/useSpotOpenOrders";
export { useSpotOrderHistory } from "./headless/hooks/order/useSpotOrderHistory";
export { useSpotUserFills } from "./headless/hooks/order/useSpotUserFills";
export {
  useSpotTwapHistory,
  useSpotTwapHistoryStream,
  useSpotTwapSliceFills,
  useSpotTwapSliceFillsStream,
  useSpotTwapStates,
} from "./headless/hooks/order/useSpotTwap";
export {
  useSpotOrderBook,
  useSpotOrderBookSelection,
} from "./headless/hooks/market-data/useSpotOrderBook";
// —— 写动作面（ADR-0108）：每个写按钮一个成品 action，壳只拿 disabled / reason / isPending / run。——
export {
  useCancelSpotOrderActions,
  useModifySpotOrderActions,
  useSpotChartOrderLineWriteEnabled,
  useSpotPlaceOrderAction,
  useTerminateSpotTwapActions,
} from "./headless/actions/useSpotWriteActions";
export type {
  ModifySpotOrderActionFactory,
  SpotPlaceOrderAction,
  SpotPlaceOrderConfirmPayload,
  SpotPlaceOrderResult,
  SpotWriteAction,
  SpotWriteBlocker,
  TerminateSpotTwapActionFactory,
} from "./headless/actions/useSpotWriteActions";
// 账户级 Spot Dusting 开关（SIGLA-1023）：服务端值 + 切换写动作，状态只认 HL。
export { useSpotDusting } from "./headless/actions/useSpotDusting";
export type { SpotDusting, SpotDustingBlocker } from "./headless/actions/useSpotDusting";

export { useSpotOrderTicketSelection } from "./headless/hooks/order/useSpotOrderTicketSelection";
export { useSpotOrderTicket } from "./headless/hooks/order/useSpotOrderTicket";
export type {
  SpotOrderTicketController,
  UseSpotOrderTicketInput,
} from "./headless/hooks/order/useSpotOrderTicket";
export type { HlOrderBookState as SpotOrderBookState } from "@sigla/shared-kernel";
export {
  useSpotLastPriceChange,
  type SpotLastPriceChange,
  type SpotPriceChange,
} from "./headless/hooks/market-data/useSpotLastPriceChange";
export {
  useSpotRecentTrades,
  type SpotRecentTradesResult,
} from "./headless/hooks/market-data/useSpotRecentTrades";
export { useActiveSpotMarketReconciler } from "./headless/hooks/market-data/useActiveSpotMarket";
export {
  useActiveSpotCoin,
  useActiveSpotMarket,
  useActiveSpotMarketSubscription,
} from "./headless/hooks/market-data/useActiveSpotMarket";
// —— headless stores ——
// spot 收藏 store（key=wsCoin；与 perp coinFavorites 物理隔离）。
export {
  spotFavoriteMarketEntry,
  bindSpotFavoritesStorage,
  useSpotFavorites,
  useToggleSpotFavorite,
  type SpotFavoriteMarketEntry,
} from "./headless/stores/spotFavorites";
export { bindSpotOrderTicketPreferences } from "./application/order/spotOrderTicketState";
export { useSpotChaseRunner } from "./headless/providers/spotChaseRunnerContext";
export type { SpotChaseSession } from "./headless/providers/spotChaseRunnerContext";
export {
  useSpotChaseSessions,
  useReadSpotChaseActiveCount,
} from "./headless/hooks/order/useSpotChaseSessions";
// —— headless providers ——
export { SpotRuntimeProvider } from "./headless/providers/SpotRuntimeProvider";
export { createSpotRuntime } from "./headless/providers/spotRuntime";
export { spotRuntimeSlot } from "./headless/providers/spotRuntimeSlot";
export { SpotChaseRunnerProvider } from "./headless/providers/SpotChaseRunnerProvider";
export type { SpotRuntime, SpotRuntimeDeps } from "./headless/providers/spotRuntime";
export { useSpotCandleFeed } from "./headless/hooks/market-data/useSpotCandleFeed";

export type { SpotOrderTicketSnapshot } from "./application/order/ticket/SpotOrderTicketRuntime";

export { useSpotUserFillsByTime } from "./headless/hooks/order/useSpotUserFillsByTime";
