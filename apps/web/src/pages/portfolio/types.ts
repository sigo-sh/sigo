// Portfolio 壳内共享类型（视图行 / tab / 图表维度 / 页面 props）。
import type { ReactNode } from "react";

import type { AccountAbstractionMode } from "@sigla/account";
import type { DailyUserVolumeHistory, UserFeeOverview, UserFeeTiers } from "@sigla/perps";
import type {
  AccountModeSummary,
  PortfolioActivityData,
  PortfolioHistorySnapshot,
  PortfolioOverview,
  PortfolioOverviewScope,
  PortfolioOverviewTimeRange,
} from "@sigla/portfolio";
import type { Address } from "@sigla/shared-kernel";

import type { PortfolioAccountActions } from "./header/portfolioAccountActions";

/**
 * Portfolio `?tab=` 深链词汇 ⇄ 共用账户活动面板 tab value 的单一来源（SIGLA-1288）。
 * route `validateSearch` 白名单与 `ACTIVITY_TAB_FOR_ROUTE` / `ROUTE_FOR_ACTIVITY_TAB` 全从它派生，
 * 消除两份列表漂移——新增一个 tab 只改这一处。
 */
const PORTFOLIO_ACTIVITY_TAB_ENTRIES = [
  ["balances", "balances"],
  ["positions", "positions"],
  ["open-orders", "orders"],
  ["twap", "twap"],
  ["trade-history", "tradeHistory"],
  ["funding-history", "funding"],
  ["order-history", "orderHistory"],
  ["outcomes", "outcomes"],
  ["chase", "chase"],
  ["interest", "interest"],
  ["deposits-withdrawals", "deposits-withdrawals"],
] as const satisfies ReadonlyArray<readonly [string, string]>;

export type PortfolioActivityTab = (typeof PORTFOLIO_ACTIVITY_TAB_ENTRIES)[number][0];

/** route `?tab=` 白名单（`validateSearch` 用）。 */
export const PORTFOLIO_ACTIVITY_TABS: ReadonlyArray<PortfolioActivityTab> =
  PORTFOLIO_ACTIVITY_TAB_ENTRIES.map(([route]) => route);

/** `?tab=` 深链值 → 共用面板 tab value。 */
export const ACTIVITY_TAB_FOR_ROUTE: Readonly<Record<PortfolioActivityTab, string>> =
  Object.fromEntries(PORTFOLIO_ACTIVITY_TAB_ENTRIES) as Record<PortfolioActivityTab, string>;

/** 共用面板 tab value → `?tab=` 深链值（切 tab 回写 URL 用）。 */
export const ROUTE_FOR_ACTIVITY_TAB: ReadonlyMap<string, PortfolioActivityTab> = new Map(
  PORTFOLIO_ACTIVITY_TAB_ENTRIES.map(([route, activity]) => [activity, route]),
);

export type ChartMetric = "value" | "pnl" | "perps-pnl";
// 时间窗 / scope 值是 `@sigla/portfolio` 偏好契约的语义 enum（SIGLA-1272）——不得用展示文案
// 当存储值，文案映射见各卡的 `*Label` 函数。
export type ChartRange = PortfolioOverviewTimeRange;
export type PerformanceRange = PortfolioOverviewTimeRange;
export type ProductScope = PortfolioOverviewScope;
export type FeeMarket = "Perps" | "Spot";

export interface PortfolioPageProps {
  readonly onDeposit: () => void;
  readonly onWithdraw: () => void;
  /** Perps ⇄ Spot（内部划转弹窗）；仅 Manual 账户渲染，判据见 `isPerpsSpotTransferVisible`。 */
  readonly onInternalTransfer?: () => void;
  readonly initialTab?: PortfolioActivityTab;
  /** 活动面板 tab 实际切换后回调：调用方回写 `?tab=`（replace，不堆历史）。 */
  readonly onActivityTabChange?: (tab: PortfolioActivityTab) => void;
  readonly portfolioData?: PortfolioPageData;
}

export interface PortfolioPageData {
  readonly accountAddress: Address | undefined;
  readonly accountMode?: AccountAbstractionMode;
  /** 顶栏 Send / EVM ⇄ Core 的可用性与弹窗数据（`usePortfolioAccountActions`）。 */
  readonly accountActions?: PortfolioAccountActions;
  readonly overview: PortfolioOverview;
  /** Account Health 卡的来源：与交易页账户摘要同一份投影（margin ratio / 维持保证金 / 杠杆按模式取字段）。 */
  readonly accountModeSummary?: AccountModeSummary;
  readonly history: ReadonlyArray<PortfolioHistorySnapshot>;
  readonly volumeHistory: ReadonlyArray<DailyUserVolumeHistory>;
  readonly userFeeOverview?: UserFeeOverview;
  /** Fee Schedule 弹窗：档位表 / 当前档 / 折扣投影；`feeSchedule` 缺失时缺席。 */
  readonly userFeeTiers?: UserFeeTiers;
  readonly isVolumeHistoryLoading: boolean;
  readonly isVolumeHistoryError: boolean;
  readonly activity: PortfolioActivityData;
  /** overview 首屏取数中（Equity Breakdown 数值位出骨架）。 */
  readonly isOverviewLoading: boolean;
  /** portfolio history 首屏取数中（Performance 数值位与图表卡出加载态）。 */
  readonly isHistoryLoading: boolean;
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly onRefresh: () => void;
}

export interface DataRow {
  readonly id: string;
}

export interface ModalTableRow extends DataRow {
  readonly cells: readonly ReactNode[];
  readonly highlight?: boolean;
}
