import { calculateMaxDrawdownPct, safeBN } from "@sigla/shared-kernel/server";

export type PortfolioHistoryRange =
  "day" | "week" | "month" | "allTime" | "perpDay" | "perpWeek" | "perpMonth" | "perpAllTime";

export interface PortfolioHistoryPoint {
  readonly timestamp: number;
  readonly value: string;
}

export interface PortfolioHistorySnapshot {
  readonly range: PortfolioHistoryRange;
  readonly accountValueHistory: ReadonlyArray<PortfolioHistoryPoint>;
  readonly pnlHistory: ReadonlyArray<PortfolioHistoryPoint>;
  readonly volumeUsdc: string;
}

export interface PortfolioHistorySummary {
  readonly latestAccountValueUsdc: string;
  readonly latestPnlUsdc: string;
  readonly accountValueChangeUsdc: string;
  readonly accountValueChangePct: string;
  /**
   * 区间盈亏（HL `pnlHistory` 首尾差，已由 HL 净出入金调整——比 `accountValueChangeUsdc`
   * 更贴近「交易盈亏」，不会把入金误算成收益）。
   * 百分比分母取区间起点账户价值（与 `accountValueChangePct` 同一基准，两者可比）。
   * @see https://hyperliquid.gitbook.io/hyperliquid-docs/trading/portfolio-graphs
   */
  readonly pnlChangeUsdc: string;
  /**
   * 分母（区间起点账户价值）≤ 0 时为 `undefined`——典型是 `allTime` 从零起步的账户，
   * 此时百分比本身未知，不得印 `"0"` 冒充零。
   */
  readonly pnlChangePct: string | undefined;
  readonly maxDrawdownPct: string;
  readonly volumeUsdc: string;
}

function latestValue(points: ReadonlyArray<PortfolioHistoryPoint>): string {
  return safeBN(points.at(-1)?.value).toFixed();
}

function firstValue(points: ReadonlyArray<PortfolioHistoryPoint>): string {
  return safeBN(points[0]?.value).toFixed();
}

function calculateChangePct(fromValue: string, toValue: string): string {
  const from = safeBN(fromValue);
  if (from.lte(0)) return "0";
  return safeBN(toValue).minus(from).dividedBy(from).multipliedBy(100).toFixed();
}

/**
 * 分母（区间起点账户价值）≤ 0 时百分比未知，返回 `undefined`——不得印 `"0"` 把「未知」
 * 冒充成「零」（典型场景：`allTime` 档从零起步的账户）。
 */
function calculateChangeRatioPct(changeValue: string, baseValue: string): string | undefined {
  const base = safeBN(baseValue);
  if (base.lte(0)) return undefined;
  return safeBN(changeValue).dividedBy(base).multipliedBy(100).toFixed();
}

export function summarizePortfolioHistory(
  snapshot: PortfolioHistorySnapshot,
): PortfolioHistorySummary {
  const firstAccountValue = firstValue(snapshot.accountValueHistory);
  const latestAccountValue = latestValue(snapshot.accountValueHistory);
  const accountValueChange = safeBN(latestAccountValue).minus(safeBN(firstAccountValue));

  const firstPnl = firstValue(snapshot.pnlHistory);
  const latestPnl = latestValue(snapshot.pnlHistory);
  const pnlChange = safeBN(latestPnl).minus(safeBN(firstPnl));

  return {
    latestAccountValueUsdc: latestAccountValue,
    latestPnlUsdc: latestPnl,
    accountValueChangeUsdc: accountValueChange.toFixed(),
    accountValueChangePct: calculateChangePct(firstAccountValue, latestAccountValue),
    pnlChangeUsdc: pnlChange.toFixed(),
    pnlChangePct: calculateChangeRatioPct(pnlChange.toFixed(), firstAccountValue),
    maxDrawdownPct: calculateMaxDrawdownPct(snapshot.accountValueHistory, snapshot.pnlHistory),
    volumeUsdc: safeBN(snapshot.volumeUsdc).toFixed(),
  };
}

/** 可缺席快照的窗口摘要（壳已按自己的区间映射挑好快照）；无快照 ⇒ undefined。 */
export function portfolioHistorySummaryOf(
  snapshot: PortfolioHistorySnapshot | undefined,
): PortfolioHistorySummary | undefined {
  return snapshot === undefined ? undefined : summarizePortfolioHistory(snapshot);
}
