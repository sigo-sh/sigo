// Portfolio 概览卡片的展示派生（history snapshot → 卡片展示模型；无数据回退设计 fixture）。
import type { ReactNode } from "react";
import BigNumber from "bignumber.js";

import type {
  AccountModeSummary,
  PortfolioHistoryRange,
  PortfolioHistorySnapshot,
  PortfolioHistorySummary,
} from "@sigla/portfolio";
import { formatPercent as formatPercentValue, withThousands } from "@sigla/shared-kernel";

import {
  formatPercent,
  formatSignedPercent,
  formatSignedUsd,
  formatUsd,
  numberForChart,
  signedTone,
} from "@/platform/format/amountFormat";

import type {
  ChartMetric,
  ChartRange,
  PerformanceRange,
  PortfolioPageData,
  ProductScope,
} from "../types";
import { CHART_LABELS } from "./chartLabels";
import { CHART_RANGE_TO_PERPS_HISTORY_RANGE } from "./constants";

export interface PerformanceDisplay {
  readonly pnl: string;
  readonly pnlTone?: "up" | "down" | undefined;
  readonly volume: string;
  readonly dd: string;
}

export interface EquitySummaryDisplay {
  readonly total: string;
  readonly trading: string;
  readonly vault: string;
  readonly earn: string;
}

export interface AccountHealthDisplay {
  /** 健康度状态文案的 tone；缺数据时 undefined（"--"）。 */
  readonly status: "healthy" | "atRisk" | undefined;
  readonly marginRatio: string;
  /** 进度条填充宽度（CSS 百分比串，已 clamp 到 0–100）。 */
  readonly marginRatioWidth: string;
  readonly maintenanceMargin: string;
  readonly accountLeverage: string;
}

export interface ChartDisplay {
  readonly label: ReactNode;
  readonly headline: string;
  readonly sub?: string;
  readonly subTone?: "up" | "down" | undefined;
  readonly tone: "accent" | "up" | "down";
  readonly points: readonly PortfolioChartPoint[];
}

export interface PortfolioChartPoint {
  readonly timestamp: number;
  readonly rawValue: string;
  /** 仅供图表坐标定位；tooltip 始终读取 rawValue。 */
  readonly plotValue: number;
}

function historyRangeForChart(metric: ChartMetric, range: ChartRange): PortfolioHistoryRange {
  if (metric === "perps-pnl") return CHART_RANGE_TO_PERPS_HISTORY_RANGE[range];
  return range;
}

function historyRangeForPerformance(
  scope: ProductScope,
  range: PerformanceRange,
): PortfolioHistoryRange {
  if (scope === "perps") return CHART_RANGE_TO_PERPS_HISTORY_RANGE[range];
  return range;
}

/** 图表卡所选指标 / 区间对应的历史快照（窗口摘要由卡片经 `portfolioHistorySummaryOf` 取）。 */
export function chartHistorySnapshot(
  metric: ChartMetric,
  range: ChartRange,
  portfolioData: PortfolioPageData | undefined,
): PortfolioHistorySnapshot | undefined {
  return portfolioData === undefined
    ? undefined
    : findHistorySnapshot(portfolioData.history, historyRangeForChart(metric, range));
}

/** 绩效卡所选口径 / 区间对应的历史快照（窗口摘要由卡片经 `portfolioHistorySummaryOf` 取）。 */
export function performanceHistorySnapshot(
  range: PerformanceRange,
  scope: ProductScope,
  portfolioData: PortfolioPageData | undefined,
): PortfolioHistorySnapshot | undefined {
  return portfolioData === undefined
    ? undefined
    : findHistorySnapshot(portfolioData.history, historyRangeForPerformance(scope, range));
}

function findHistorySnapshot(
  history: ReadonlyArray<PortfolioHistorySnapshot>,
  range: PortfolioHistoryRange,
): PortfolioHistorySnapshot | undefined {
  return history.find((snapshot) => snapshot.range === range);
}

function formatKnownUsd(value: string | undefined): string {
  return value === undefined ? "--" : formatUsd(value);
}

function historyPointsForChart(
  snapshot: PortfolioHistorySnapshot | undefined,
  metric: ChartMetric,
): readonly PortfolioChartPoint[] {
  if (!snapshot) return [];
  const points = metric === "value" ? snapshot.accountValueHistory : snapshot.pnlHistory;
  return points.map((point) => ({
    timestamp: point.timestamp,
    rawValue: point.value,
    plotValue: numberForChart(point.value),
  }));
}

/** `summary` = `performanceHistorySnapshot(...)` 的窗口摘要；快照缺席 ⇒ undefined。 */
export function getPerformanceDisplay(
  portfolioData: PortfolioPageData | undefined,
  summary: PortfolioHistorySummary | undefined,
): PerformanceDisplay {
  if (!portfolioData) return { pnl: "--", volume: "--", dd: "--" };
  if (!summary) return { pnl: "--", volume: "--", dd: "--" };

  return {
    pnl: formatSignedUsd(summary.latestPnlUsdc),
    pnlTone: signedTone(summary.latestPnlUsdc),
    volume: formatUsd(summary.volumeUsdc),
    dd: formatPercent(summary.maxDrawdownPct),
  };
}

export function getEquitySummary(
  portfolioData: PortfolioPageData | undefined,
): EquitySummaryDisplay {
  if (!portfolioData) {
    return { total: "--", trading: "--", vault: "--", earn: "--" };
  }

  return {
    total: formatKnownUsd(portfolioData.overview.totalEquityUsdc),
    trading: formatKnownUsd(portfolioData.overview.tradingEquityUsdc),
    vault: formatKnownUsd(portfolioData.overview.vaultEquityUsdc),
    earn: formatKnownUsd(portfolioData.overview.earnBalanceUsdc),
  };
}

const HUNDRED = 100;

/** 三种账户模式各有一套字段名，这里收成同一个 (ratio / risk / 维持保证金 / 杠杆) 四元组。 */
function accountHealthInputs(summary: AccountModeSummary): {
  readonly ratio: BigNumber | undefined;
  readonly risk: "normal" | "high" | undefined;
  readonly maintenance: BigNumber | undefined;
  readonly leverage: BigNumber | undefined;
} {
  switch (summary.kind) {
    case "manual":
      return {
        ratio: summary.crossMarginRatio,
        risk: summary.crossMarginRiskLevel,
        maintenance: summary.maintenanceMarginUsdc,
        leverage: summary.crossAccountLeverage,
      };
    case "unified":
      return {
        ratio: summary.unifiedAccountRatio,
        risk: summary.unifiedAccountRiskLevel,
        maintenance: summary.perpsMaintenanceMarginUsdc,
        leverage: summary.unifiedAccountLeverage,
      };
    case "portfolioMargin":
      return {
        ratio: summary.portfolioMarginRatio,
        risk: summary.portfolioMarginRiskLevel,
        maintenance: summary.perpsMaintenanceMarginUsdc,
        leverage: summary.portfolioAccountLeverage,
      };
    default:
      return { ratio: undefined, risk: undefined, maintenance: undefined, leverage: undefined };
  }
}

/** Account Health 卡（稿 `PFHealthCard`）：ratio / 杠杆口径与交易页账户摘要同一份格式。 */
export function getAccountHealthDisplay(
  summary: AccountModeSummary | undefined,
): AccountHealthDisplay {
  const { ratio, risk, maintenance, leverage } =
    summary === undefined
      ? { ratio: undefined, risk: undefined, maintenance: undefined, leverage: undefined }
      : accountHealthInputs(summary);
  const ratioPct = ratio?.multipliedBy(HUNDRED);
  return {
    status: risk === undefined ? undefined : risk === "high" ? "atRisk" : "healthy",
    marginRatio:
      ratioPct === undefined ? "--" : `${withThousands(formatPercentValue(ratioPct, 2))}%`,
    marginRatioWidth:
      ratioPct === undefined
        ? "0%"
        : `${formatPercentValue(BigNumber.min(HUNDRED, BigNumber.max(0, ratioPct)), 2)}%`,
    maintenanceMargin: maintenance === undefined ? "--" : formatUsd(maintenance.toFixed()),
    accountLeverage:
      leverage === undefined ? "--" : `${withThousands(formatPercentValue(leverage, 2))}x`,
  };
}

/** `summary` = `chartHistorySnapshot(...)` 的窗口摘要；快照缺席 ⇒ undefined。 */
export function getChartDisplay(
  metric: ChartMetric,
  range: ChartRange,
  portfolioData: PortfolioPageData | undefined,
  summary: PortfolioHistorySummary | undefined,
): ChartDisplay {
  const label = CHART_LABELS[metric];
  if (!portfolioData) {
    return { label, headline: "--", tone: "accent", points: [] };
  }

  const snapshot = chartHistorySnapshot(metric, range, portfolioData);
  const points = historyPointsForChart(snapshot, metric);

  if (metric === "value") {
    const sub =
      summary === undefined
        ? undefined
        : `${formatSignedUsd(summary.accountValueChangeUsdc)} (${formatSignedPercent(
            summary.accountValueChangePct,
          )})`;

    return {
      label,
      headline: summary === undefined ? "--" : formatUsd(summary.latestAccountValueUsdc),
      ...(sub === undefined ? {} : { sub }),
      ...(summary === undefined ? {} : { subTone: signedTone(summary.accountValueChangeUsdc) }),
      tone: "accent",
      points,
    };
  }

  const latestPnl = summary?.latestPnlUsdc ?? "0";
  return {
    label,
    headline: formatSignedUsd(latestPnl),
    tone: signedTone(latestPnl) ?? "accent",
    points,
  };
}
