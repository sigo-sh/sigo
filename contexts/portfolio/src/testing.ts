/** @sigla/portfolio/testing —— Portfolio context 测试摆设（ADR-0323 §5）。 */

// —— 壳测试的 fake runtime：绑到 `portfolioRuntimeSlot`，portfolio 自有的读跑假 `/info` ——
export { createTestPortfolioRuntime } from "./testing/createTestPortfolioRuntime";
export type { TestPortfolioRuntimeOptions } from "./testing/createTestPortfolioRuntime";
export type {
  RawNonFundingLedgerResponse,
  RawPortfolioHistoryResponse,
} from "./infrastructure/PortfolioInfoRepository";

// —— 常量与纯函数摆设：断言默认值 / 造 storage 串 / 造投影 ——
export {
  ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS,
  OUTCOME_SORT_COLUMNS,
  POSITION_SORT_COLUMNS,
} from "./application/account-activity/accountActivityOrdering";
export {
  ACCOUNT_ACTIVITY_PREFERENCES_KEY,
  DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
  serializeAccountActivityPreferences,
  updateAccountActivityPreferenceTable,
} from "./application/account-activity/accountActivityPreferences";
export { indexSpotMarketsByCoin } from "./application/account-activity/accountActivityRows";
export {
  DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES,
  PORTFOLIO_OVERVIEW_PREFERENCES_KEY,
} from "./application/portfolioOverviewPreferences";
export { summarizePortfolioHistory } from "./domain/PortfolioHistory";
