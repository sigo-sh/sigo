// @sigla/outcome — Outcome (prediction market) context。Published Language 见 ./CONTEXT.md。
//
// 出口纪律（ADR-0049 / ADR-0323 §5）：**纯 headless 内核 —— 单一 `.` 门 = 唯一 Published Language**。只发布
// 类型 + `headless/`（仅 react + 中立库）的 `use*` hook / `*Provider` / 装配（`create*Runtime` / `*RuntimeSlot` /
// `bind*`）；订阅数据的派生由读模型 hook 返回，壳的纯投影走 `/shell`，测试摆设走 `/testing`，其他 context
// 要的纯函数 / 实体走 `/server`，
// **传递闭包零 web UI 栈**（@sigla/uikit / react-dom / @sigla/widgets / lucide / charting-library）。
// web JSX View 已回 apps/web/src/app/trade/outcome；native View 在 apps/mobile。两壳消费本门与 `/shell`。
// headless-purity 探针强制本门纯净（context import 零 UI 栈）。
export type {
  OutcomeIconIdentity,
  OutcomeBrowseMarket,
  OutcomeQuestion,
  OutcomeSlot,
  StandaloneOutcome,
} from "./domain/entities/OutcomeQuestion";
export type { OutcomeCategory } from "./domain/metadata/outcomeCategory";
export type { OutcomeSpreadMetrics } from "./domain/calculators/projectOutcomeSpread";
export type { OutcomeSide } from "./domain/value-objects/OutcomeSide";
export type {
  OutcomeSettlementDetails,
  OutcomeSettlementRule,
} from "./domain/metadata/outcomeSettlementDetails";
export type {
  OutcomeCard,
  OutcomeCardRow,
  OutcomeCardRowDot,
} from "./application/browse/outcomeCard";
export type { OutcomeIdentityKey } from "./application/browse/outcomeCard";
// 浏览页筛选 / 排序 / 分段投影（SIGLA-2165，设计规格 §3 / §7）：两壳经 `/shell` 的 `projectOutcomeBrowse` 取投影。
export type {
  OutcomeBrowseAllProjection,
  OutcomeBrowseCategoryFilter,
  OutcomeBrowseCategoryProjection,
  OutcomeBrowseFilters,
  OutcomeBrowseInput,
  OutcomeBrowseProjection,
  OutcomeBrowseSection,
  OutcomeBrowseSort,
} from "./application/browse/outcomeBrowse";
// 选择器概率摘要（ADR-0142 §1）：随 `OutcomeCard.chanceSummary` 发布；领先项概率随 Selector Entry 的
// `ticker.leadingChance` 发布（ADR-0179）。
export type {
  OutcomeChanceEntry,
  OutcomeChanceSummary,
} from "./domain/calculators/outcomeChanceSummary";
// 选择器 outcome entries（ADR-0179）：outcome 实现 `@sigla/market-selector` 的 Selector Entry 端口。
export type {
  OutcomeSelectorEntry,
  OutcomeSelectorInputs,
  OutcomeSelectorSource,
  OutcomeSelectorTicker,
} from "./application/market-selector/outcomeSelectorEntry";
export { useOutcomeSelectorEntries } from "./headless/hooks/market-selector/useOutcomeSelectorEntries";
export type {
  OutcomePresentation,
  OutcomePresentationInput,
} from "./domain/metadata/outcomeTemplatePresentation";
export type {
  OutcomeNavigationTarget,
  OutcomeSideTarget,
  ResolvedOutcomeLocator,
} from "./application/browse/outcomeNavigation";
export { useActiveOutcomeMarketIdentity } from "./headless/hooks/market-identity/useActiveOutcomeMarketIdentity";
// —— domain entity 类型（实体实例由 hook 产出；测试摆设走 `/testing`，其他 context 生产代码走 `/server`）——
export type { OutcomeMarket } from "./domain/entities/OutcomeMarket";
export type { OutcomeBalance } from "./domain/entities/OutcomeBalance";
export type { OutcomeOpenOrder } from "./domain/entities/OutcomeOpenOrder";
export type { OutcomeHistoricalOrder } from "./domain/entities/OutcomeHistoricalOrder";
export type { OutcomeFill } from "./domain/entities/OutcomeFill";
export type { OutcomeFillFields } from "./domain/entities/OutcomeFill";
export type {
  OutcomeCloseMarketIssue,
  OutcomePosition,
  OutcomePositionFilters,
  OutcomePositionMarketOption,
  OutcomePositionMarketFilter,
  OutcomePositionMarketKey,
  OutcomePositionSideFilter,
} from "./application/account/projectOutcomePositions";
export type { OutcomePnlCellDisplay } from "./application/account/outcomePositionCellSelectors";
// 持仓摘要（SIGLA-2166）：浏览页「Your outcomes」条的行数 / 合计估值 / 合计盈亏。
export type { OutcomePositionsSummary } from "./application/account/summarizeOutcomePositions";
// —— application：下单评估类型 ——
export type { OutcomeOrderType } from "./application/order/OutcomeOrderAssessment";
export type { OutcomeOrderTicketIntent } from "./application/order/outcomeOrderTicketReducer";
// 偏好 adapter 接缝（壳 bootstrap 接持久化）：装配绑定，返回断开函数。
export { bindOutcomeOrderTicketPreferences } from "./application/order/outcomeOrderPreferencesPort";
export type { OutcomeClosePlan } from "./application/order/closeOutcomePositions";
export type {
  OutcomeCloseLimitDraft,
  OutcomeCloseLimitIssue,
} from "./application/order/closeOutcomePositionAtLimit";
// 下单 / 平仓提交回执（ADR-0187）：内核分类，壳按 code 穷尽映射文案、按 effect 调账户命令。
export type {
  OutcomeCloseEntry,
  OutcomeCloseFeedbackCode,
  OutcomeCloseReceipt,
  OutcomeOrderFeedbackCode,
  OutcomeOrderReceipt,
  OutcomeOrderTicketSubmitOutcome,
} from "./application/order/outcomeOrderFeedback";
// 提交回执 store 形状（SIGLA-1571）挂在 runtime 的 `visibleSubmission` 上，不新增 `.` 门导出名
// （arch-order-ticket 棘轮只准减；壳经 store 快照推断，不必具名出门）。
// —— infrastructure：交易仓储契约类型（下单表单 TIF）——
export type { TimeInForce } from "./infrastructure/OutcomeExchangeRepository";
// —— headless hooks ——
export {
  useActiveOutcomeCoin,
  useActiveOutcomeCoinSubscription,
} from "./headless/hooks/useActiveOutcomeCoin";
export { useActiveOutcomeMarket } from "./headless/hooks/useActiveOutcomeMarket";
export type { ActiveOutcomeMarket } from "./headless/hooks/useActiveOutcomeMarket";
export { useOutcomeHeaderStats } from "./headless/hooks/useOutcomeHeaderStats";
export type { OutcomeTicker } from "./domain/entities/OutcomeTicker";
export { useOutcomeCatalog } from "./headless/hooks/useOutcomeCatalog";
export { useOutcomeUniverse } from "./headless/hooks/useOutcomeUniverse";
export { useSettledOutcomeMarkets } from "./headless/hooks/useSettledOutcomeMarkets";
export { useOutcomeBalances } from "./headless/hooks/useOutcomeBalances";
export { useOutcomeConvertAmount } from "./headless/hooks/convert/useOutcomeConvertAmount";
export { useOutcomeConvertCapacity } from "./headless/hooks/convert/useOutcomeConvertCapacity";
export type { OutcomeConvertCapacity } from "./headless/hooks/convert/useOutcomeConvertCapacity";
export type { OutcomeConvertIssue } from "./headless/hooks/convert/useOutcomeConvertAmount";
export { useOutcomePositions } from "./headless/hooks/useOutcomePositions";
export {
  useOutcomeOpenOrders,
  useOutcomeOrderHistory,
  useOutcomeUserFills,
} from "./headless/hooks/useOutcomeAccountActivity";
// `useOutcomeExchangeRepo` **不出门**（ADR-0108 决策 7）：原始写面只归本 context 自己持有。
export { useOutcomeMid } from "./headless/hooks/useOutcomeMid";
export { useOutcomeOrderBook } from "./headless/hooks/useOutcomeOrderBook";
export { useOutcomeRawOrderBook } from "./headless/hooks/useOutcomeRawOrderBook";
export type { HlOrderBookState as OutcomeOrderBookState } from "@sigla/shared-kernel";
export { useOutcomeRecentTrades } from "./headless/hooks/useOutcomeRecentTrades";
// 当前侧盘口 / 成交读模型（镜像投影 + spread）：两壳盘口容器消费。
export {
  useOutcomeSideOrderBook,
  useOutcomeSideRecentTrades,
} from "./headless/hooks/read-models/useOutcomeSideOrderBook";
export type { OutcomeSideOrderBook } from "./headless/hooks/read-models/useOutcomeSideOrderBook";
export type { OutcomeTrade } from "./infrastructure/outcomeChannels";
// 浏览 / 详情 / 收藏栏读模型（收壳已有输入的纯投影经 `@sigla/outcome/shell`）。
export {
  useOutcomeCards,
  useOutcomeFavoriteMarkets,
  useOutcomeLocator,
  useOutcomeNavigationTarget,
  useOutcomeProbabilityWindow,
} from "./headless/hooks/read-models/useOutcomeBrowseReadModels";
export type { OutcomeFavoriteMarket } from "./headless/hooks/read-models/useOutcomeBrowseReadModels";
// —— 写动作面（ADR-0108）：每个写按钮一个成品 action，壳只拿 disabled / reason / isPending / run。——
export {
  useCancelOutcomeOrderActions,
  useMergeOutcomeAction,
  useMergeQuestionAction,
  useNegateOutcomeAction,
  useOutcomeCloseAllAction,
  useOutcomeCloseRowActions,
  useOutcomeCloseRowLimitAction,
  useOutcomePlaceOrderAction,
  useSplitOutcomeAction,
} from "./headless/actions/useOutcomeWriteActions";
export type {
  OutcomeCloseAction,
  OutcomeCloseRowActionFactory,
  OutcomeMergeOutcomeSubmission,
  OutcomeMergeQuestionSubmission,
  OutcomeNegateOutcomeSubmission,
  OutcomePlaceOrderAction,
  OutcomePlaceOrderBlocker,
  OutcomeSplitSubmission,
  OutcomeWriteAction,
  OutcomeWriteBlocker,
} from "./headless/actions/useOutcomeWriteActions";
export { useOutcomeOrderTicketSelection } from "./headless/hooks/order/useOutcomeOrderTicketSelection";
export { useOutcomeOrderTicket } from "./headless/hooks/order/useOutcomeOrderTicket";
export type {
  OutcomeOrderTicketController,
  UseOutcomeOrderTicketInput,
} from "./headless/hooks/order/useOutcomeOrderTicket";
export type { OutcomeOrderFeeRates } from "./domain/calculators/outcomeOrderFeeRates";
export type { OutcomeOrderTicketSnapshot } from "./application/order/ticket/OutcomeOrderTicketRuntime";
// —— headless providers ——
export { OutcomeRuntimeProvider } from "./headless/providers/OutcomeRuntimeProvider";
export { createOutcomeRuntime } from "./headless/providers/outcomeRuntime";
export type { OutcomeRuntime, OutcomeRuntimeDeps } from "./headless/providers/outcomeRuntime";
export { outcomeRuntimeSlot } from "./headless/providers/outcomeRuntimeSlot";
export { useOutcomeCandleFeed } from "./headless/hooks/useOutcomeCandleFeed";
export { useOutcomeProbabilityHistory } from "./headless/hooks/useOutcomeProbabilityHistory";
export type {
  OutcomeProbabilityLine,
  OutcomeProbabilityLineInput,
} from "./headless/hooks/useOutcomeProbabilityHistory";
export type {
  OutcomeProbabilityPoint,
  OutcomeProbabilityWindow,
} from "./domain/calculators/outcomeProbabilityHistory";
// Outcome 收藏 store（key=OutcomeCard.identityKey；与 Perp/Spot 物理隔离）。
export {
  outcomeFavoriteMarketEntry,
  bindOutcomeFavoritesStorage,
  useOutcomeFavorites,
  useToggleOutcomeFavorite,
} from "./headless/stores/outcomeFavorites";
