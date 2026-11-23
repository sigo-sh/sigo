// Portfolio 页面本地 UI 状态（总览卡的维度切换 / 弹窗）。
// 统计卡 scope、统计卡 / 图表卡时间窗持久化（SIGLA-1272，`usePortfolioOverviewPreferences`）；
// metric tab、feeMarket、弹窗开关保持会话内（官方 reload 恒回默认，`feeMarket` 持久化不在本票范围）。
// 活动区的 tab / 筛选归共用账户活动面板自己管（@/account AccountActivityView）。
import { useReducer, type Dispatch } from "react";

import type { ChartMetric, ChartRange, FeeMarket, PerformanceRange, ProductScope } from "./types";
import { usePortfolioOverviewPreferences } from "./usePortfolioOverviewPreferences";

interface PortfolioPageSessionState {
  readonly feeMarket: FeeMarket;
  readonly chartMetric: ChartMetric;
  readonly openModal: "fee" | "volume" | "linkStaking" | null;
}

export interface PortfolioPageState extends PortfolioPageSessionState {
  readonly performanceRange: PerformanceRange;
  readonly productScope: ProductScope;
  readonly chartRange: ChartRange;
}

export type PortfolioPageStateAction =
  | { readonly type: "feeMarket"; readonly value: FeeMarket }
  | { readonly type: "performanceRange"; readonly value: PerformanceRange }
  | { readonly type: "productScope"; readonly value: ProductScope }
  | { readonly type: "chartMetric"; readonly value: ChartMetric }
  | { readonly type: "chartRange"; readonly value: ChartRange }
  | { readonly type: "openModal"; readonly value: "fee" | "volume" | "linkStaking" | null };

const INITIAL_SESSION_STATE: PortfolioPageSessionState = {
  feeMarket: "Perps",
  chartMetric: "value",
  openModal: null,
};

function sessionReducer(
  state: PortfolioPageSessionState,
  action: PortfolioPageStateAction,
): PortfolioPageSessionState {
  switch (action.type) {
    case "feeMarket":
    case "chartMetric":
    case "openModal":
      return { ...state, [action.type]: action.value };
    default:
      return state;
  }
}

export function usePortfolioPageState(): readonly [
  PortfolioPageState,
  Dispatch<PortfolioPageStateAction>,
] {
  const [session, dispatchSession] = useReducer(sessionReducer, INITIAL_SESSION_STATE);
  const { preferences, update: updatePreferences } = usePortfolioOverviewPreferences();

  const dispatch: Dispatch<PortfolioPageStateAction> = (action) => {
    switch (action.type) {
      case "performanceRange":
        updatePreferences({ performanceRange: action.value });
        return;
      case "productScope":
        updatePreferences({ performanceScope: action.value });
        return;
      case "chartRange":
        updatePreferences({ chartRange: action.value });
        return;
      default:
        dispatchSession(action);
    }
  };

  const state: PortfolioPageState = {
    ...session,
    performanceRange: preferences.performanceRange,
    productScope: preferences.performanceScope,
    chartRange: preferences.chartRange,
  };

  return [state, dispatch];
}
