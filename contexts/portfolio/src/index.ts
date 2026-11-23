// @sigla/portfolio — Portfolio 总览(纯读投影/Conformist)。见 ./CONTEXT.md。
// 出口纪律（ADR-0323 §5）：`.` 门只出类型、`use*` hook、Provider 与壳装配；渲染期派生走读模型 hook
// （收输入、返回算好的值），壳非渲染代码（storage 绑定 / 事件回调）走 `/shell`，Worker 壳走 `/server`，
// 测试摆设走 `/testing`。

export type {
  AccountModeSummary,
  ReadyAccountModeSummary,
  TradePortfolioBalanceInput,
  TradePortfolioOutcomeMarkInput,
  TradePortfolioValueInput,
} from "./domain/AccountModeSummary";
export type {
  PortfolioOverview,
  PortfolioOverviewInput,
  PortfolioEquityComponent,
  PortfolioEquitySlice,
  SpotBalanceValuationInput,
  VaultEquityInput,
} from "./domain/PortfolioOverview";
export type {
  PortfolioLedgerActivity,
  PortfolioTransferActionKind,
  PortfolioTransferActionToken,
  PortfolioTransferEvent,
  PortfolioTransferLocation,
} from "./domain/PortfolioActivity";
export type {
  PortfolioHistoryPoint,
  PortfolioHistoryRange,
  PortfolioHistorySummary,
  PortfolioHistorySnapshot,
} from "./domain/PortfolioHistory";

export type { PortfolioRangeKey } from "./domain/PortfolioRange";
export { usePortfolioActivity } from "./headless/hooks/usePortfolioActivity";
export { useSpotPnlBlankContext } from "./headless/hooks/useSpotPnlBlankContext";
export {
  usePortfolioBalances,
  type PortfolioBalancesRead,
} from "./headless/hooks/usePortfolioBalances";
export { usePortfolioHistory } from "./headless/hooks/usePortfolioHistory";
export { PortfolioRuntimeProvider } from "./headless/providers/PortfolioRuntimeProvider";
export { createPortfolioRuntime } from "./headless/providers/portfolioRuntime";
export type { PortfolioRuntime, PortfolioRuntimeDeps } from "./headless/providers/portfolioRuntime";
export { portfolioRuntimeSlot } from "./headless/providers/portfolioRuntimeSlot";
export { usePortfolioOverview } from "./headless/hooks/usePortfolioOverview";
export { useAccountModeSummary } from "./headless/hooks/useAccountModeSummary";
export { useMarginAdjustMaxAddable } from "./headless/hooks/useMarginAdjustMaxAddable";
export type { MarginAdjustLimitDisplay } from "./headless/hooks/useMarginAdjustMaxAddable";
export { usePerpCollateralSymbol } from "./headless/hooks/usePerpCollateralSymbol";
export {
  useAccountSummarySource,
  type AccountSummaryRefresh,
  type AccountSummarySource,
} from "./headless/hooks/useAccountSummarySource";
export {
  usePortfolioBalancesRefresh,
  type PortfolioBalancesRefresh,
} from "./headless/hooks/usePortfolioBalancesRefresh";
// 资金动作（提现 / 划转 / send）的写后回读：受影响的账户读集合归本 context，两壳只调这一个
export { useRefreshAccountBalances } from "./headless/hooks/useRefreshAccountBalances";

export type {
  AccountHistoryJoinRead,
  AccountHistoryRead,
  AccountHistoryReadInput,
  AccountHistoryRecovery,
  AccountHistoryTable,
} from "./application/accountHistoryRead";
export { useAccountHistoryTableRead } from "./headless/hooks/useAccountHistoryTableRead";
export type { AccountHistoryTableSource } from "./headless/hooks/useAccountHistoryTableRead";
export type {
  AccountSummaryBalances,
  AccountSummaryRead,
  AccountSummaryReadInput,
  AccountSummaryRecovery,
  AccountSummarySlice,
  AccountSummarySliceRead,
  AccountSummarySnapshot,
} from "./application/accountSummaryRead";
export {
  useAccountActivity,
  type AccountActivityDemand,
  type AccountActivityOptions,
  type AccountActivityRead,
  type AccountActivitySurfaceKind,
} from "./headless/hooks/account-activity/useAccountActivity";
export { useAccountPositionsRead } from "./headless/hooks/account-activity/useAccountPositionsRead";
export type {
  AccountActivityBalancesPreferences,
  AccountActivityPositionsPreferences,
  AccountActivityFilterableTableKey,
  AccountActivityFundingHistoryPreferences,
  AccountActivityHistoryTableKey,
  AccountActivityOpenOrdersPreferences,
  AccountActivityOrderHistoryPreferences,
  AccountActivityOutcomesPreferences,
  AccountActivityPreferences,
  AccountActivityPreferenceTables,
  AccountActivityTradeHistoryPreferences,
  AccountActivityTransferActionFilter,
  AccountActivityTransfersPreferences,
  AccountActivityTwapPreferences,
  AccountActivityTwapTypeFilter,
  StoredAccountActivityPreferences,
} from "./application/account-activity/accountActivityPreferences";
export type {
  PortfolioOverviewPreferences,
  PortfolioOverviewScope,
  PortfolioOverviewTimeRange,
  StoredPortfolioOverviewPreferences,
} from "./application/portfolioOverviewPreferences";
export type { AccountTransfersProjection } from "./application/account-activity/accountTransfersProjection";
export type {
  AccountTwapProjection,
  AccountTwapSubTableProjection,
} from "./application/account-activity/accountTwapProjection";
export type {
  AccountPositionRow,
  AccountPositionsProjection,
} from "./application/account-activity/accountPositionsProjection";
export type {
  TwapActivityRows,
  TwapActivitySource,
} from "./application/account-activity/accountTwapActivityRows";
export type { TwapMarketMaps } from "./application/account-activity/accountTwapRows";

export type {
  HistoricalOrderStatus,
  HistoricalOrderStatusPresentation,
} from "./application/account-activity/historicalOrderStatus";
export type {
  AccountHistorySource,
  AccountHistorySourcesRead,
} from "./application/account-activity/accountHistorySources";
export type {
  AccountHistoryTableProjectionInput,
  AccountHistoryTableWindow,
} from "./application/account-activity/accountHistoryTableProjection";
export type {
  AccountOpenOrdersProjection,
  AccountOpenOrdersProjectionInput,
} from "./application/account-activity/accountOpenOrdersProjection";
export type {
  ActivityMarketOptionsConfig,
  AccountActivityMarketFilter,
  AccountActivityMarketOption,
  AccountActivityRoleFilter,
  AccountActivityRowFilter,
  AccountActivityRowIdentity,
  AccountActivitySideFilter,
  AccountActivityTypeFilter,
} from "./application/account-activity/accountActivityProjection";
export type {
  AccountActivityOrdering,
  AccountActivitySortTable,
  AccountActivitySortValue,
} from "./application/account-activity/accountActivityOrdering";
// TWAP / Chase 实时子表的表头排序行（排序不进偏好契约，由壳持会话内状态）。
export type {
  ChaseSortRow,
  TwapFillSortRow,
  TwapOrderSortRow,
} from "./application/account-activity/accountLiveActivityOrdering";
// 挂单 / 历史订单 / 成交 / 资金费行（读模型 + 市场目录 → 带筛选身份的行）：第三方地址视角（vault 详情）用自己的
// 读模型喂同一份投影，行身份与交易页同口径。
export type {
  AccountActivityMarketMaps,
  AccountFillRow,
  AccountFundingRow,
  AccountHistoricalOrderRow,
  AccountOpenOrderRow,
  OutcomeMarketEntry,
} from "./application/account-activity/accountActivityRows";
// vault 账户活动（`@sigla/vaults` 读模型 → 账户活动读模型 / 行）：web vault 详情表与 mobile vault 账户卡共用。
export type { VaultTwapRecords } from "./application/account-activity/vaultAccountActivityRows";
export {
  usePortfolioTwapActivity,
  type PortfolioTwapActivity,
} from "./headless/hooks/usePortfolioTwapActivity";
export type { PortfolioTwapActiveRow } from "./application/account-activity/accountTwapActivityRows";
export type { PortfolioAssetContract } from "./domain/PortfolioAssetContract";
export type {
  AccountOrderValue,
  PortfolioActivityData,
  PortfolioBalanceActivityRow,
  PortfolioFundingActivityRow,
  PortfolioInterestActivityRow,
  PortfolioOpenOrderActivityRow,
  PortfolioOrderHistoryActivityRow,
  PortfolioPositionActivityRow,
  PortfolioTradeActivityRow,
  PortfolioTransferActivityRow,
  PortfolioTwapActivityRow,
  PortfolioTwapFillActivityRow,
  PortfolioTwapHistoryActivityRow,
  PortfolioTwapHistoryStatus,
} from "./application/PortfolioActivityData";

export type { ClosedTradeRow, ProfileFill } from "./domain/calculators/ProfileTradeHistory";
export { useProfileTradingActivity } from "./headless/hooks/useProfileTradingActivity";
export type {
  ProfileReadStatus,
  ProfileTradingActivity,
} from "./application/profileTradingActivity";
// 账户活动的纯投影 / 排序 / 偏好判据走 `/shell`（渲染期与回调都是普通调用）；这里只留它们的形状。
export type { AccountActivityDefaultOrderings } from "./application/account-activity/accountActivityOrdering";
export type { AccountActivitySortColumns } from "./application/account-activity/accountLiveActivityOrdering";
export type {
  AccountActivitySortedTableKey,
  AccountActivityTableRows,
} from "./application/account-activity/accountActivityTableRows";
export type { AccountHistoryWindowInput } from "./application/account-activity/accountHistoryWindows";
export type {
  AccountFillTableRow,
  AccountFillTableView,
  AccountFundingTableRow,
  AccountFundingTableView,
  AccountHistoricalOrderTableRow,
  AccountHistoricalOrderTableView,
} from "./application/account-activity/accountActivityPresentation";
// vault 详情（第三方地址视角）：`@sigla/vaults` 读模型 → 账户活动行 / 持仓 / 余额 / TWAP 读模型。
export type {
  VaultAccountActivityData,
  VaultAccountActivityInput,
} from "./application/account-activity/vaultAccountActivityRows";
export type { PortfolioRangeOptions } from "./domain/PortfolioRange";
