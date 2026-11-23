/**
 * Portfolio context 的 `/shell` 门：壳（apps/web / apps/mobile / apps/desktop）的 React-free 消费面
 * （无 React / zustand / web 栈，`arch-headless-purity` 机检，与 `/server` 同污染规格）。
 *
 * 消费方（ADR-0323 §5）：
 * - 偏好 storage 适配（web localStorage / mobile kv-store）：读出修补、序列化、按表打补丁、清筛选。
 * - 纯投影 / 排序 / 判据：收壳已有的输入（偏好、行、快照、vault 读模型），返回算好的值。渲染期与
 *   事件回调（表头点击换列 / 翻向、筛选补丁收窄、「Export as CSV」逐行投影）都是普通函数调用。
 *
 * 不收：要订阅数据的读模型（走 `.` 门 `use*` hook）；零消费者的名字（本门不是第二个胖包根）。
 */

// —— 账户活动偏好：storage 绑定（SIGLA-517，两壳共用一份恢复规则）+ 契约默认值 / 筛选判据 ——
export {
  accountActivityTypeFilterOptions,
  ACCOUNT_ACTIVITY_PREFERENCES_KEY,
  clearAccountActivityFilters,
  DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
  hasActiveAccountActivityFilters,
  isAccountActivityTwapTypeFilter,
  readAccountActivityPreferences,
  serializeAccountActivityPreferences,
  updateAccountActivityPreferenceTable,
} from "./application/account-activity/accountActivityPreferences";

// —— Portfolio 总览偏好的 storage 绑定（SIGLA-1272）——
export {
  PORTFOLIO_OVERVIEW_PREFERENCES_KEY,
  readPortfolioOverviewPreferences,
  serializePortfolioOverviewPreferences,
  updatePortfolioOverviewPreferences,
} from "./application/portfolioOverviewPreferences";

// —— 表头排序：默认排序、可排序列集、按有效排序排行；点击换列 / 翻向（web 两态 / mobile 三态）——
export {
  ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS,
  nextAccountActivityOrdering,
  sortAccountActivityRows,
  toggleAccountActivityOrdering,
} from "./application/account-activity/accountActivityOrdering";
export {
  ACCOUNT_ACTIVITY_SORT_COLUMNS,
  sortChaseActiveRows,
  sortChaseHistoryRows,
  sortTwapActiveRows,
  sortTwapFillRows,
  sortTwapHistoryRows,
  twapHistoryRuntimeSeconds,
} from "./application/account-activity/accountLiveActivityOrdering";

// —— 各表筛选 / 窗口 / 投影（收偏好与行、返回算好的值）——
export {
  accountActivityMarketOptions,
  filterAccountActivityRows,
} from "./application/account-activity/accountActivityProjection";
export { projectAccountActivityTableRows } from "./application/account-activity/accountActivityTableRows";
export {
  projectFundingHistoryWindow,
  projectOrderHistoryWindow,
  projectTradeHistoryWindow,
} from "./application/account-activity/accountHistoryWindows";
export { projectAccountOpenOrders } from "./application/account-activity/accountOpenOrdersProjection";
export { projectAccountPositions } from "./application/account-activity/accountPositionsProjection";
export { projectAccountTransfers } from "./application/account-activity/accountTransfersProjection";
export { projectAccountTwap } from "./application/account-activity/accountTwapProjection";
export { projectTwapActivityRows } from "./application/account-activity/accountTwapActivityRows";
export { indexSpotMarketsByCoin } from "./application/account-activity/accountActivityRows";

// —— 表格行视图：行 + 已格式化的单元格文本；「Export as CSV」取同一份逐行投影，导出值即表格显示文本 ——
export {
  presentAccountFillTableRow,
  presentAccountFillTableRows,
  presentAccountFundingTableRow,
  presentAccountFundingTableRows,
  presentAccountHistoricalOrderTableRows,
} from "./application/account-activity/accountActivityPresentation";
export { resolvePortfolioAssetContracts } from "./domain/PortfolioAssetContract";

// —— vault 详情（第三方地址视角）：`@sigla/vaults` 读模型 → 与交易页同口径的账户活动读模型 ——
export { projectVaultAccountActivity } from "./application/account-activity/vaultAccountActivityRows";

// —— 区间：档位、所选档快照 / 窗口摘要（历史未到 ⇒ undefined）、Profile 无成交判定 ——
export { PORTFOLIO_RANGE_OPTIONS, rangeSnapshotOf, rangeSummaryOf } from "./domain/PortfolioRange";
export { portfolioHistorySummaryOf } from "./domain/PortfolioHistory";
export { hasNoTrades } from "./application/profileTradingActivity";

// —— Order History 状态文案（主状态 + 细分原因 tooltip；两壳共用，ADR-0331 §1）——
export { orderStatusLabel, orderStatusReason } from "./headless/feedback/orderStatusText";

// —— Earn 汇总条：Vaults / Staking / Lend 三块加总与 Earned all-time（ADR-0331 §4）——
export { calculateEarnOverview } from "./domain/calculators/EarnOverviewCalculator";
export type { EarnOverview, EarnOverviewInput } from "./domain/calculators/EarnOverviewCalculator";

// —— 展示口径：费率 / 折扣 / 返佣 / 账户摘要无量纲值（ADR-0331 §1，两壳原各写一份 format.ts）——
export {
  formatDiscountPercent,
  formatFeeRate,
  formatFeeVolumeBound,
  formatMakerVolumeShare,
  formatRebateRate,
  formatRebateShare,
  formatStakedHype,
} from "./headless/format/feeFormat";
export {
  formatLeverage,
  formatPct,
  formatRatioPct,
  numberForChart,
} from "./headless/format/accountFormat";
