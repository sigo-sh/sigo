// @sigla/portfolio/server —— 本 context 的**服务端消费面**（SIGLA-1651；先例 `@sigla/prediction/server`，
// ADR-0083 D4 / ADR-0049 Addendum 2026-07-25）。
//
// 与 `.` 门分的是**不同的轴**：`.` 分「平台 UI 轴」（两壳共同消费的 headless Published Language），
// 本门分「**运行时目标轴**」——消费方是 Worker（`apps/bot` 账户总览 / 收益表现 tool 与保证金率条件），
// 只要 `portfolio` 读 repository + `AccountModeSummary` 公式（保证金率与 App 账户卡同口径）。
//
// 出口纪律同 perps / prediction 的 `/server` 门：禁 React 与 zustand（`arch-headless-purity` +
// `tooling/server-gate-probe` bundle 闸），index 只导出真有服务端消费方的符号，门后 kernel 依赖走
// `@sigla/shared-kernel/server`。**本门不 import perps / spot**：`AccountModeSummary` 的入参按结构
// 声明，perps / spot 的实体结构性满足，跨 context 拼装归消费方（`contexts/bot` application）。

// —— 收益表现读（HL `portfolio`）——
export { PortfolioInfoRepository } from "./infrastructure/PortfolioInfoRepository";
export type { PortfolioInfoClient } from "./infrastructure/PortfolioInfoRepository";
export type { PortfolioHistorySnapshot } from "./domain/PortfolioHistory";

// —— 账户模式汇总（保证金率 / 账户杠杆 / 权益，App 账户卡同一份公式）——
export {
  buildAccountModeSummary,
  buildTradePortfolioValue,
  marginRatioFromAccountModeSummary,
  tradingEquityFromAccountModeSummary,
} from "./domain/AccountModeSummary";
export type {
  AccountModeSummaryDexRisk,
  AccountModeSummaryMode,
  AccountModeSummaryValuation,
  ReadyAccountModeSummary,
  TradePortfolioBalanceInput,
} from "./domain/AccountModeSummary";

// —— 收益表现摘要（Portfolio 页同口径：区间账户价值变化、PnL 首尾差、最大回撤，SIGLA-1657）——
export { summarizePortfolioHistory } from "./domain/PortfolioHistory";
