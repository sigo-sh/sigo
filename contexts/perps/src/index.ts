// @sigla/perps — Perps Trading context（含 Funding）。Published Language 见 ./CONTEXT.md。
//
// 出口纪律（架构审查 Wave 3，2026-06-12；`.` 出口门反转定案 2026-06-21 → ADR-0049 纯 headless 单门收官）：
// **`.` 默认门 = 平台中立 headless Published Language** —— 只发布类型、`use*`、`*Provider`、
// `create*Runtime` / `*RuntimeSlot` / `bind*`（ADR-0323 §5，`arch:root-gate` 机检），**传递闭包零 web UI 栈**
// （@sigla/uikit / react-dom / lucide / @sigla/widgets）。壳的非渲染代码走 `/shell`，Worker 与其它 context 的
// 非 React 代码走 `/server`，测试摆设（实体构造、fake runtime）走 `/testing`。
// 这是 apps/web 与 apps/mobile 共同消费的契约门（RN/Hermes 直接可消费，见 ADR-0033）。
// **ADR-0049（2026-07-01 迁完）：perps 已收敛为纯 headless 单 `.` 门**——无 `web.ts`/`/web` 子路径、
// 无 ui/ 层、无 i18n catalog（JSX 全回 apps/web，其 `<Trans>`/`t` 串由 apps/web 自持 catalog）。
// index = 真实消费面：只导出存在外部消费方（apps/web / apps/mobile）的符号；包内互用走相对路径，
// 不走本文件；新消费方出现时按 CONTEXT-MAP「刻意发布」逐个加——禁止"先导出备着"。

// —— 壳级 runtime 注入（Web/mobile composition root 各装配一次 HL realtime）——
export { PerpsRuntimeProvider } from "./headless/providers/PerpsRuntimeProvider";
export { createPerpsRuntime } from "./headless/providers/perpsRuntime";
export { perpsRuntimeSlot } from "./headless/providers/perpsRuntimeSlot";
export { ChaseRunnerProvider } from "./headless/providers/ChaseRunnerProvider";
export { useChaseRunner } from "./headless/providers/chaseRunnerContext";
export { useChaseSessions } from "./headless/hooks/order/useChaseSessions";
export {
  useChaseBoundaryDraft,
  useChaseBoundaryPreference,
} from "./headless/hooks/chase/useChaseBoundaryDraft";
export type {
  ChaseBoundaryDraft,
  ChaseBoundaryDraftContext,
  ChaseBoundaryPlatform,
  ChaseBoundaryPreference,
  ChaseBoundarySurface,
  StoredChaseBoundaryPreference,
  UseChaseBoundaryPreferenceState,
} from "./headless/hooks/chase/chaseBoundaryDraft";
export type { ChaseSession, ChaseId } from "./application/order/chase/ChaseRunner";
export type { PerpsRuntime, PerpsRuntimeDeps } from "./headless/providers/perpsRuntime";

// —— 活跃市场（当前交易对 canonical 真值，ADR-0018；URL adapter 在 app 壳）——
export {
  useActiveCoin,
  useActiveMarket,
  useActiveMarketReconciler,
} from "./headless/hooks/market-data/useActiveMarket";
export {
  useActivePerpMarketIdentity,
  usePerpMarketIdentityOf,
} from "./headless/hooks/market-identity/usePerpMarketIdentity";
export type { UsePerpMarketIdentityOptions } from "./headless/hooks/market-identity/usePerpMarketIdentity";
export {
  usePerpMarkets,
  useAllPerpMarkets,
  usePerpMarket,
  useMarketMid,
  type PerpMarketsRead,
} from "./headless/hooks/market-data/useMarketMid";
export {
  useMarketPriceFormatter,
  useMarketPriceFormatterState,
  useOrderBookPriceFormatterState,
  type MarketPriceFormatter,
  type MarketPriceFormatterState,
} from "./headless/hooks/market-data/useMarketPriceFormatter";

// —— 行情详情读切片（apps/mobile 行情详情屏消费，issue 03；apps/web 走自己的 web View）——
export { useAssetCtx } from "./headless/hooks/market-data/useAssetCtx";
export { useOrderBook } from "./headless/hooks/market-data/useOrderBook";
export { usePerpsBbo } from "./headless/hooks/market-data/usePerpsBbo";
export type { PerpsBboByCoin } from "./headless/hooks/market-data/usePerpsBbo";
export type { PerpsBbo } from "./domain/entities/OrderBookProjection";
export type { PerpsSpreadMetrics } from "./domain/entities/OrderBookProjection";
export { usePerpsOrderBook } from "./headless/hooks/market-data/usePerpsOrderBook";
export type { HlOrderBookState as PerpsOrderBookState } from "@sigla/shared-kernel";
export type { PerpsOwnOrderBookLevel } from "./application/market-data/projectPerpsOwnOrderBookLevels";
export {
  useRecentTrades,
  type RecentTradesResult,
} from "./headless/hooks/market-data/useRecentTrades";
export { useLastPriceChange } from "./headless/hooks/market-data/useLastPriceChange";
export type { LastPriceChange, PriceChange } from "./headless/hooks/market-data/useLastPriceChange";
export type { PerpTrade } from "./infrastructure/PerpsSubscriptionRepository";
export { useHourlyFundingCountdown } from "./headless/hooks/market-data/useHourlyFundingCountdown";
export { useMarketFundingHistory } from "./headless/hooks/market-data/useMarketFundingHistory";
export type {
  AggregatedMarketFundingRate,
  MarketFundingRange,
} from "./domain/entities/MarketFundingHistory";
// useSecondTick：每秒整点 re-render 的标量 tick——apps/web marketData 行情条算 funding 倒计时
// 下一整点（MarketHeaderView/MobileMarketHeaderView，ADR-0049 issue 08）。
export { useSecondTick } from "./headless/hooks/useSecondTick";
export type { OrderBookLevel, OrderBookProjection } from "./domain/entities/OrderBookProjection";

// —— SymbolSelector 消费面（apps/web trade/SymbolSelector 多 context 聚合视图）——
// DailyChange：24h 涨跌读模型派生（diff/ratio）——apps/web marketData 行情条格式化器消费
// （MarketHeaderView/MobileMarketHeaderView，ADR-0049 issue 08）。
export type { Ticker, DailyChange } from "./domain/entities/Ticker";
export { useHip3BannerDismissal } from "./headless/hooks/market-data/useHip3BannerDismissal";
export { useHip3DisclaimerAcknowledgement } from "./headless/hooks/market-data/useHip3DisclaimerAcknowledgement";
export type { Hip3BannerPreferenceStorage } from "./application/market/Hip3BannerPreferenceStorage";
// HIP-3 领域规则：pre-launch 判据（选择器 preLaunch tab）与 wire asset id 公式。
// `hlAssetId` 刻意不出门：CONTEXT.md 明写「壳层自行推算 HIP-3 asset id」是反模式，
// 壳要 wire asset id 就读 `PerpMarket.assetIndex`。
// 全部 perp dex 的 ctx：WS allDexsAssetCtxs 单订阅（ADR-0152），全市场表唯一 ctx 来源。
export { useAllAssetCtxs } from "./headless/hooks/market-data/useAllAssetCtxs";
// Perp 资产类别词表（ADR-0142）：与 `@sigla/market-selector` 端口侧词表同值同序。
// 资产类别推导 / 可发现 Perp Dex / Strict 可见判据只在 perps 内部用于产出 Selector Entry（ADR-0179），
// 不再出门——壳不判资产类别，只拿 entry。
export type { CryptoSubClass } from "./domain/value-objects/cryptoSubClassRoster";
export type { PerpAssetClass, TradfiSubClass } from "./domain/value-objects/perpAssetClass";
// 选择器 perp entries（ADR-0179）：perps 实现 `@sigla/market-selector` 的 Selector Entry 端口，
// 壳只做三 hook 组合 + display 投影。纯函数出门供壳测试摆 entry。
export type {
  PerpSelectorEntry,
  PerpSelectorInputs,
  PerpSelectorSource,
  PerpSelectorTicker,
} from "./application/market-selector/perpSelectorEntry";
export {
  usePerpSelectorEntries,
  type UsePerpSelectorEntriesOptions,
} from "./headless/hooks/market-selector/usePerpSelectorEntries";
export { usePerpAnnotations } from "./headless/hooks/market-data/universe/usePerpAnnotations";
// HIP-3 抵押币符号解析（SIGLA-595）：perps 内核只发「某 dex 的抵押币 token index」，
// 符号由壳 join spot tokens（`useSpotMarkets().tokens`，index → name）解析。
export {
  usePerpCollateralTokenIndex,
  usePerpCollateralTokenIndexes,
} from "./headless/hooks/market-data/universe/usePerpDexMultiverse";
export type { AssetCtx, PerpAnnotation } from "./domain/entities/AssetCtx";
export { useCoinFavorites, useToggleCoinFavorite } from "./headless/stores/coinFavorites";

// —— Funding Comparison 读模型（apps/web /funding-comparison 页消费，SIGLA-1368）——
export type {
  FundingArbDirection,
  FundingComparisonTone,
  FundingTimeHorizon,
} from "./domain/calculators/FundingComparisonCalculator";
export type {
  FundingComparisonOrdering,
  FundingComparisonSortKey,
  SortDirection as FundingComparisonSortDirection,
} from "./application/funding-comparison/projectFundingComparisonOrdering";
export type {
  FundingComparisonPageSize,
  FundingComparisonPagination,
} from "./application/funding-comparison/projectFundingComparisonPagination";
export {
  useFundingComparisonHorizon,
  useFundingComparisonOrdering,
  type FundingComparisonPreferenceStorage,
} from "./headless/stores/fundingComparisonPreferences";
export { useFundingComparisonRows } from "./headless/hooks/funding-comparison/useFundingComparisonRows";

// —— 账户切片读模型（apps/web app/funding 出入金宿主消费）——
export {
  useAccountSummary,
  useFundingHistory,
  useOpenOrders,
  useOrderHistory,
} from "./headless/hooks/account/useAccountRead";
export type { FundingHistoryScope } from "./headless/hooks/account/useAccountRead";
// 账户读的写后回读入口——壳里的出入金 / 账户类型写动作消费（同 spot 的 useRefreshSpotAccount*）。
// 单数按地址（未就绪即 no-op）· 复数射程是缓存里全部地址；别合成一个可选参数，见该文件头。
export {
  useRefreshPerpsAccount,
  useRefreshPerpsAccounts,
} from "./headless/hooks/account/usePerpsAccountRefresh";
export type { PerpsAccountRead } from "./headless/hooks/account/usePerpsAccountRefresh";
export { usePerpsAccountRisk } from "./headless/hooks/position/usePerpsAccountRisk";
export type { PerpsAccountRiskRead } from "./headless/hooks/position/usePerpsAccountRisk";
export type {
  PerpsAccountRiskPosition,
  PerpsDexAccountRisk,
  PerpsMarginRiskSummary,
} from "./domain/entities/PerpsAccountRiskSlice";
// 逐仓加保证金上限（SIGLA-1311）：按账户 abstraction × dex 抵押币四分支，两壳弹窗共用的 headless 读。
export { useMarginAddLimit } from "./headless/hooks/position/useMarginAddLimit";
export type {
  MarginAddLimitInput,
  MarginAddLimitRead,
} from "./headless/hooks/position/useMarginAddLimit";
export type { MaxAddableMarginInput } from "./domain/calculators/marginAddLimit";
// 全 DEX 持仓（主 DEX + HIP-3，SIGLA-910）：与 usePerpsAccountRisk 共用 allDexsClearinghouseState 订阅。
export { usePerpsDexPositions } from "./headless/hooks/position/usePerpsDexPositions";
export type { PerpsDexPositionsRead } from "./headless/hooks/position/usePerpsDexPositions";
export type { PerpsDexPositions } from "./domain/entities/PerpsDexPositions";
// 持仓面板的持仓读（SIGLA-1076）：全 DEX 持仓 × 全 multiverse 市场，逐行带所属 DEX 账户切片。
export { usePerpsOpenPositions } from "./headless/hooks/position/usePerpsOpenPositions";
export type { PerpsOpenPositionsRead } from "./headless/hooks/position/usePerpsOpenPositions";
// 某 market 当前仓位的唯一读口（SIGLA-1310）：主 DEX 走账户摘要，HIP-3 市场改走全 DEX 持仓读模型。
// 下单区 Current Position / Reduce Only 上限 / Margin Mode 切换前置判定都消费这一个口，不各自重算。
export { usePositionForMarket } from "./headless/hooks/position/usePositionForMarket";

// —— 账户只读屏读切片（apps/mobile Account tab 消费，issue 05；apps/web 走自己的 web View）——
// 持仓 PnL/Position Value 需实时 mark 重算 → 发布 useMarkPrice（保证金视图投影 `positionMarginView` 经 `/shell`，
// 内部走 application 层 MarginService）；成交历史 useUserFills；读模型类型供 RN View 标注 props。
export { useUserFills } from "./headless/hooks/account/useAccountRead";
export { useFirstFillAt } from "./headless/hooks/account/useFirstFillAt";
export { useMarkPrice, useReadMarkSnapshot } from "./headless/hooks/market-data/useAssetCtx";
// 行情新鲜度（ADR-0324）：标记价 / mids 的 stale / lost 由壳渲染，壳不自己判时。
export {
  useMarkPriceFreshness,
  useMidsFreshness,
} from "./headless/hooks/market-data/useMarketDataFreshness";
// 一组 coin 的 markPx（逐 coin activeAssetCtx）：Portfolio 持仓只订持仓 coin，不订全市场 ctx（ADR-0152）。
export { useMarkPrices } from "./headless/hooks/market-data/useMarkPrices";
export type {
  IsolatedMarginAdjustPreview,
  PositionMarginView,
  OrderMarginEstimate,
} from "./application/margin/MarginService";
export type { AccountSummaryFields } from "./domain/entities/AccountSummary";
export type { TradeCapacityFields } from "./domain/entities/TradeCapacity";
export { useTradeCapacity } from "./headless/hooks/order/useTradeCapacity";
// activeAssetData 权威帧就绪：弹出前预取兜底 + 壳按长生命周期常驻「当前交易对 + 持仓币」的租约。
export { useTradeCapacityPrefetch } from "./headless/hooks/order/useTradeCapacityPrefetch";
export { useTradeCapacityLease } from "./headless/hooks/order/useTradeCapacityLease";
// PositionFields：构造 Position 读模型的入参——apps/web chart 覆盖物选择器单测 fixture
// （`new Position(...)`）消费（ADR-0049 issue 07）。
export type { PositionFields } from "./domain/entities/Position";
export type {
  AttachedTpslExecution,
  AttachedTpslKind,
  AttachedTpslLegFields,
  OrderExecutionPrice,
  OrderFields,
} from "./domain/entities/Order";
// Fill / HistoricalOrder：读模型 entity 类（值导出）——apps/web history 面板渲染 + 单测 fixture
// （`new Fill(...)` / `new HistoricalOrder(...)`）消费（ADR-0049 issue 05）；Fields 供测试构造。
export type { FillFields } from "./domain/entities/Fill";
export type { FundingEvent } from "./domain/entities/FundingEvent";
export type { UserFunding } from "./domain/entities/AccountDto";
export type { HistoricalOrderFields } from "./domain/entities/HistoricalOrder";
export type { TwapOrder } from "./domain/entities/TwapOrder";

export type { OrderSide } from "./domain/value-objects/orderDraftTypes";

// —— 下单表单 headless 面（apps/mobile / apps/web 共同消费）——
// controller 一次发布字段、双向 verdict、intent 与 TOCTOU-safe submit；草稿与 reducer 留 context 内部。
export { useOrderTicket } from "./headless/hooks/order/useOrderTicket";
export type {
  PerpsOrderTicketController,
  UsePerpsOrderTicketInput,
} from "./headless/hooks/order/useOrderTicket";
export type {
  PerpsOrderTicketFields,
  PerpsSideVerdict,
} from "./application/order/ticket/resolveOrderTicket";
export type { PerpsOrderTicketFooter } from "./application/order/ticket/perpsOrderFooter";
export type { NetPositionPreview } from "./domain/calculators/netPositionPreview";

// —— 写动作面（ADR-0108）：每个写按钮一个成品 action，壳只拿 disabled / reason / isPending / run。——
export { usePlaceOrderAction } from "./headless/actions/usePlaceOrderAction";
export { useQuickOrderActions } from "./headless/actions/useQuickOrderAction";
export {
  useMarketCloseActions,
  useReverseActions,
} from "./headless/actions/useClosePositionActions";
export type {
  PerpsCloseAction,
  ReverseActionFactory,
  SemanticCloseActionFactory,
} from "./headless/actions/useClosePositionActions";
// 单仓平仓票（市价 / 限价 / Chase / Trailing）：草稿 + 回显字段 + 唯一裁决 + 成品写动作，两壳共用。
export { usePositionCloseAction } from "./headless/actions/usePositionCloseAction";
export type {
  PositionCloseAction,
  PositionCloseBlocker,
  PositionCloseFields,
  PositionCloseResult,
  TrailingCloseParams,
} from "./headless/actions/usePositionCloseAction";
export {
  useMarginModeAction,
  useUpdateLeverageAction,
} from "./headless/actions/useAccountSettingActions";
export type {
  AccountSettingBlocker,
  PerpsAccountSettingAction,
} from "./headless/actions/useAccountSettingActions";
export { useAdjustMarginAction } from "./headless/actions/useAdjustMarginAction";
export type { MarginAdjustTab } from "./application/margin/marginAdjustTicket";
export type {
  MarginAdjustFeedbackCode,
  PerpsMarginAdjustReceipt,
} from "./application/margin/marginAdjustReceipt";
export {
  useCancelAllOrdersAction,
  useCancelOrderActions,
  useChartOrderLineWriteEnabled,
  useCloseAllPositionsAction,
  useModifyOrderActions,
  useTerminateTwapActions,
} from "./headless/actions/useCancelActions";
export type {
  CancelBlocker,
  CancelOrderActionFactory,
  ModifyOrderActionFactory,
  PerpsCancelAction,
  TerminateTwapActionFactory,
} from "./headless/actions/useCancelActions";
export { usePositionTpslAction } from "./headless/actions/usePositionTpslAction";
export type { PerpsPositionTpslAction } from "./headless/actions/usePositionTpslAction";
export type { PerpsQuickOrderAction } from "./headless/actions/useQuickOrderAction";
export type {
  PerpsPlaceOrderAction,
  PerpsPlaceOrderConfirmPayload,
  PerpsPlaceOrderResult,
} from "./headless/actions/usePlaceOrderAction";
export type { PerpsOrderTicketPreferencesPort } from "./headless/stores/orderTicketStore";
export type { PerpsOrderTicketIntent } from "./application/order/ticket/perpsOrderTicketReducer";
export type {
  OrderTypeTab,
  OrderBasis,
  // TifSelection：限价类单一 TIF 轴（Gtc/Ioc/Alo），web/mobile 共用。
  TifSelection,
} from "./domain/value-objects/orderDraftTypes";

// —— Trailing Stop（HL 原生 `trailingStop` action，契约见 .scratch/hl-trailing-stop/FINDINGS.md）——
export type {
  TrailingRetracement,
  TrailingRetracementUnit,
} from "./domain/value-objects/trailingStop";
export type {
  AssessChaseStartInput,
  ChaseStartAssessment,
  ChaseStartBlocker,
} from "./application/order/chase/chaseStart";
export type {
  QuickOrderAction,
  QuickOrderSelection,
  QuickOrderTicket,
  QuickOrderTicketMode,
  QuickOrderVerdict,
  ResolveQuickOrderVerdictInput,
} from "./application/order/ticket/quickOrder";
export type {
  AttachedTpslDirectionRequirement,
  OrderDraftBlocker,
  OrderDraftIssue,
  OrderDraftIssueField,
  OrderDraftRemedy,
  TriggerDirectionRequirement,
} from "./domain/value-objects/orderIssue";
export type {
  BookLevelFillIntent,
  BookLevelFillContext,
  CloseAmount,
} from "./application/order/submit/OrderSubmission";
// 免弹窗一键市价平仓的命令形状（反向 reduceOnly IOC 市价 + 固定 8% 滑点，见 useMarketCloseActions）。
export type { MarketClosePlan } from "./application/order/close/marketClose";
export type { ReversePlan } from "./application/order/close/reverseOpen";
// 各订单类型下单面板派生（纯函数，apps/mobile 输入校验 + 摘要预览复用，与 web 同源）：
// Scale 阶梯 / 条件单（市价类）保护限价换算（TWAP 时长与子单估算归 shared-kernel，ADR-0154）。
export type { ScaleLadder, ScaleSuborder } from "./domain/calculators/scaleLadder";
export type { ChaseCloidInput, ChaseCloidMetadata } from "./domain/calculators/chaseCloid";
export type { ChaseDistanceUnit, ChaseBoundaryResult } from "./domain/calculators/chaseBoundary";
export type {
  ChaseBbo,
  ChasePriceDecision,
  ChasePriceDecisionInput,
} from "./domain/calculators/chasePriceDecision";
export type {
  OrderConfirmation,
  OrderConfirmationAttachedLeg,
  OrderConfirmationFeeRates,
  OrderConfirmationFeeTier,
  OrderConfirmationOrder,
} from "./domain/calculators/orderConfirmationSummary";
export type { SlippageBookLevel } from "./domain/calculators/SlippageCalculator";
// —— 下单表单 web 面板所需平台中立内核（apps/web orderForm 消费，ADR-0049 issue 06）——
// 用户实际费率读切片（OrderFooter / TwapScheduleSummary 手续费）：
export { useUserFees } from "./headless/hooks/account/useUserFees";
export type { DailyUserVolumeDto, DailyUserVolumeHistory } from "./domain/entities/DailyUserVolume";
export type { UserFeeOverview, UserFeeRates } from "./domain/entities/UserFeeOverview";
export type {
  FeeTierRates,
  FeeTierRow,
  FeeTierUpgrade,
  MakerRebateTierRow,
  UserFeeTiers,
} from "./domain/entities/UserFeeTiers";
// 该方向最大可下量的唯一口径（普通单=服务端逐向额度 / reduce-only=可减量）——Max 一栏、滑杆
// 分母、超量门控三处共用；两壳的下单区数量展示也走它（SIGLA-65）。
// TP/SL 腿类型（下单票 `editTpslLeg` intent 的 kind）。
export type { TpslKind } from "./domain/calculators";
export { useResolvedTradingMode } from "./headless/hooks/position/useResolvedTradingMode";
// Reverse 确认摘要：实际下单量（2×）+ 反手后强平价（ADR-0101 求解器），两壳共用。
export { useReverseEstimate } from "./headless/hooks/position/useReverseEstimate";
export type { UseReverseEstimateInput } from "./headless/hooks/position/useReverseEstimate";
export type { ReverseEstimate } from "./application/order/close/reverseOpen";
// Trading Mode 写的回执契约（ADR-0311，承 SIGLA-498）：两壳只按 code 出文案，拿不到 transport 异常
// ⇒ 不可能各自重新猜测「这次到底写没写进去」。
export type { TradingModeUpdateCommand } from "./application/margin/tradingModeUpdate";
export type {
  PerpsTradingModeReceipt,
  TradingModeFeedbackCode,
} from "./application/margin/tradingModeReceipt";
export type {
  ResolvedTradingMode,
  TradingModeSelection,
  MarginModeSwitchAssessment,
  MarginModeSwitchBlock,
} from "./application/margin/tradingModePolicy";
// 保证金模式 / 杠杆写 hook（HL updateLeverage，L1 action 同写 isCross+leverage）——
// apps/mobile 复用此写路径（embedded master 直签），margin mode + 杠杆调整两入口共用。
export type { MarginMode } from "./domain/entities/Position";

// —— 下单提交 headless 面（写路径，ADR-0046）——
// apps/mobile 消费这条复用同一提交内核（OrderSession + ExchangeClient + reconcile），
// 自渲染原生 toast；apps/web 经 ui/useSubmitOrder 绑 submitToast。两壳共用同一份
// 提交 + 反馈分类 + 文案（杜绝分叉）。signer 由各壳构造 TradingSigner 注入（web=agent / mobile=embedded 直签）。
// `useExchangeRepo` **不出门**（ADR-0108 决策 7）：exchange repository 是原始写面，只归本 context
// 自己的写 hook / actions 桶持有。壳要写就消费成品动作或 toast-free 的写 hook。
export type { PlaceOrderVars } from "./domain/value-objects/orderIntent";
export type { ChaseOrderVars, OrderDraftVars } from "./domain/value-objects/orderIntent";
export type {
  OrderSubmissionOutcome,
  OrderSubmissionPhase,
  AttemptOutcome,
} from "./application/order/submit/OrderSubmitter";
// 反馈（ADR-0187）：提交结果由内核分类成交易写回执 `PerpsOrderReceipt`（account 信封 + perps code），
// 壳只 `present(receipt)`（code → 文案穷尽映射 + account `useTradingWriteEffectRunner` 执行 effect）。
// HL 拒绝原文归一化（纯）仍出门供壳翻拒单文案。
export type {
  OrderFeedbackCode,
  OrderIntent,
  FeedbackTone,
  PerpsOrderReceipt,
} from "./application/order/submit/orderFeedback";

// —— TWAP tab count chip 用（活跃数）；Portfolio activity 也消费该只读切片 ——
export { useTwapStates } from "./headless/hooks/order/useTwapRead";

// —— TWAP 面板 headless 面（apps/web app/trade/history TWAP 子表消费，ADR-0049 issue 05）——
// JSX（TwapView/Twap{Active,Fills,History}View）+ terminate toast 绑定全回 apps/web 壳，本节发布
// 该面板所需的平台中立内核：History/Fill 读切片 + 惰性 WS 桥 + terminate toast-free 提交核（generic
// callbacks，反馈由壳绑）。financial 派生（执行量/均价/PnL）全程 BigNumber，留在 entity 受 lint。
export { useTwapHistory, useTwapSliceFills } from "./headless/hooks/order/useTwapRead";
export {
  useTwapHistoryStream,
  useTwapSliceFillsStream,
} from "./headless/hooks/order/useTwapStream";

// —— Positions 面板 headless 面（apps/web app/trade/positions 持仓面板消费，ADR-0049 issue 03）——
// JSX + toast 绑定全回 apps/web 壳，本节发布该面板所需的平台中立内核：持仓行动作纯决策核 +
// 平仓草稿 hook + TPSL 协议坍缩/选择器/ROE 换算 + 持仓单元格派生 + 撤单写 hook +
// mark 快照命令式读 seam。financial 派生（PnL/保证金/ROE/平仓量）全程 BigNumber，留在 kernel 受 lint。
// 行动作纯决策核（skip→直接下发 vs 开弹窗）：
export type {
  ActiveDialog,
  PositionActionKind,
  PositionActionOptions,
  PositionActionTarget,
} from "./application/position/positionActions";
export type { SignedCellTone } from "./application/position/positionCellSelectors";
export type {
  PositionShareSnapshot,
  PositionShareSnapshotInput,
  PositionShareTone,
} from "./application/position/positionShareSnapshot";
export type {
  PositionTpslDraft,
  PositionTpslLegDraft,
  PositionTpslMode,
  PositionTpslOrderType,
  PositionTpslAssessment,
  PositionTpslBlocker,
  PositionTpslGrouping,
  PositionTpslOrderRequest,
} from "./application/position/PositionTpsl";
export type {
  PositionTpslSummary,
  PositionTpslFixedOrderSummary,
} from "./application/position/positionTpslSelectors";
export type {
  PositionTpslEstimate,
  PositionTpslLegValidity,
  PositionTpslLegView,
} from "./application/position/positionTpslLegView";
// TP/SL 数量单位（«%» ROE / «$» USD）——leg editor 输入面板消费。
export type { TpslAmountUnit } from "./domain/value-objects/orderDraftTypes";
// 持仓 TP/SL 草稿 hook（own 草稿+双腿单位+触发价⇄ROE⇄$ 绑定+legView/assessment 派生，两壳共用）。
export { usePositionTpslDraft } from "./headless/hooks/position/usePositionTpslDraft";
export type {
  PositionTpslDraftController,
  PositionTpslLegBinding,
} from "./headless/hooks/position/usePositionTpslDraft";
// 持仓 TP/SL 提交编排 hook（先撤后建 + mutation，返回结构化 outcome，toast 留壳）。
export type {
  SubmitPositionTpsl,
  PositionTpslSubmitPlan,
  PositionTpslSubmitOutcome,
} from "./headless/hooks/position/useSubmitPositionTpsl";

// —— Open Orders 面板 headless 面（apps/web app/trade/openOrders 挂单面板消费，ADR-0049 issue 04）——
// JSX（OpenOrdersView/CloseAllDialog）+ toast 绑定（useModifyOrder / Close All 回执呈现）
// 全回 apps/web 壳，本节发布该面板所需的平台中立内核：批量撤单 specs（纯选择器）+
// inline 改单纯计划器 + modify body 类型 + close-all toast-free 提交内核 + 命令载荷类型 +
// 交易时间戳格式化（纯）。financial 派生（order body 价量归一/平仓 vars）全程 BigNumber，留在 kernel 受 lint。
// orders→cancel specs（一键撤单吃视图同一份可见行，「撤的就是看到的」）。
export type { CancelSpec } from "./application/order/modify/openOrdersSelectors";
export type { VisiblePosition } from "./application/position/positionsSelectors";
export type {
  OpenOrderModifyField,
  OpenOrderModifyPlan,
  PrepareOpenOrderModifyInput,
} from "./application/order/modify/prepareOpenOrderModify";
export type { ModifyOrder } from "./application/order/modify/modifyOrderBody";
// 改单终态（accepted / rejected / unknown，SIGLA-514）：unknown = 请求发出去但没拿到确定 ack，
// 可能已经生效 ⇒ 壳不得宣称失败、不得诱导重试，收敛以权威挂单为准。两壳共用同一份判据。
export type { ModifyOrderOutcome } from "./application/order/modify/modifyOrderOutcome";
// 一键全平命令载荷类型 + 回执（ADR-0311：内核提交并分类，壳按 code 穷尽映射文案）。
export type { CloseAllItem, CloseAllMode } from "./application/order/close/closeAll";
export type {
  CloseAllFeedbackCode,
  PerpsCloseAllReceipt,
} from "./application/order/close/closeAllReceipt";
// —— K 线图覆盖物 headless 面（apps/web app/trade/chart K 线图回壳消费，ADR-0049 issue 07）——
// PerpsKlineWidget + 委托线/持仓线/成交标记/拖线改单 hook + chartOverlaySelectors（platform-bound，
// 绑 charting-library 覆盖物 API）整搬 apps/web 壳；本节发布其所需的平台中立内核：
// candle feed runtime（喂 charting-library 的 HL K 线 datafeed，仅依 shared-kernel）+ 拖线改单纯计划器。
export { usePerpsCandleFeed } from "./headless/hooks/market-data/usePerpsCandleFeed";
// 头部 24h High/Low（从 candle 派生，Ticker/ctx 不含）。
export { use24hHighLow } from "./headless/hooks/market-data/use24hHighLow";
export type {
  ChartOrderLineModifyPlan,
  FindChartOrderLineModifyReplacementInput,
  PrepareChartOrderLineModifyInput,
} from "./application/order/modify/chartOrderLineModify";
export { useReadPerpsChaseActiveCount } from "./headless/hooks/order/useChaseSessions";
export { useOrderTicketSelection } from "./headless/hooks/order/useOrderTicketSelection";
export { usePerpsOrderBookSelection } from "./headless/hooks/market-data/usePerpsOrderBook";
export type { PerpsOrderTicketSnapshot } from "./application/order/ticket/PerpsOrderTicketRuntime";
export { useUserFillsByTime } from "./headless/hooks/account/useUserFillsByTime";

// —— 读模型实体类型（值构造只在 `/testing`；跨 context 非 React 代码走 `/server`）——
export type { AccountSummary } from "./domain/entities/AccountSummary";
export type { ChaseOrder } from "./domain/entities/ChaseOrder";
export type { Fill } from "./domain/entities/Fill";
export type { FundingComparisonRow } from "./domain/entities/FundingComparisonRow";
export type { HistoricalOrder } from "./domain/entities/HistoricalOrder";
export type { AttachedTpslLeg, Order } from "./domain/entities/Order";
export type { PerpMarket } from "./domain/entities/PerpMarket";
export type { Position, PositionCumFunding } from "./domain/entities/Position";
export type { TradeCapacity } from "./domain/entities/TradeCapacity";
export type {
  PnlCellDisplay,
  SignedCellDisplay,
} from "./application/position/positionCellSelectors";

// —— 活跃市场 URL 投影订阅（切币写口 / 默认市场经 `/shell`）——
export { useActivePerpMarketSubscription } from "./headless/hooks/market-data/useActiveMarket";

// —— 装配（boot 期一次）：收藏 / Funding Comparison 偏好 / 下单票偏好的 storage 绑定，storage key 逐字不变 ——
export {
  perpFavoriteMarketEntry,
  bindPerpFavoritesStorage,
  type PerpFavoriteMarketEntry,
} from "./headless/stores/coinFavorites";
export { bindFundingComparisonPreferenceStorage } from "./headless/stores/fundingComparisonPreferences";
export { bindPerpsOrderTicketPreferences } from "./headless/stores/orderTicketStore";

// —— 渲染期读模型 hook（公式留 domain / application，ADR-0009）——
export {
  usePerpTicker,
  usePerpTickerOf,
  useResolvedPerpLocator,
  type ResolvedPerpLocatorRead,
} from "./headless/read-models/usePerpMarketReadModels";
export { useChaseOrderRows, type ChaseOrderRow } from "./headless/read-models/useChaseOrderRows";
// 纯函数投影（壳经 `/shell` 调）的出入参类型。
export type {
  FundingComparisonArbCell,
  FundingComparisonOptions,
  FundingComparisonRateCell,
  FundingComparisonTableInput,
} from "./application/funding-comparison/fundingComparisonReadModels";
export type {
  PositionFundingCells,
  PositionMarginViewSource,
} from "./application/position/positionReadModels";
export type {
  QuickOrderVerdictContext,
  QuickOrderVerdicts,
  QuickOrderVerdictsInput,
} from "./application/order/quickOrderVerdicts";
export type { TrailingRetracementInputRules } from "./domain/calculators/trailingStop";
export type { UserFeeReadModel } from "./application/fees/userFeeReadModel";
