// 区间档（24H / 7D / 30D / All）→ HL portfolio history 窗口，以及所选档的快照与摘要。
// 两壳的 Account 页与个人主页共用：一个区间值同时驱动 PnL、曲线与表现区，全产品窗口（day/week/month/allTime），
// 不用 perps-only 的 `perp*`。派生全在 `summarizePortfolioHistory`，壳只格式化。
import {
  portfolioHistorySummaryOf,
  type PortfolioHistoryRange,
  type PortfolioHistorySnapshot,
  type PortfolioHistorySummary,
} from "./PortfolioHistory";

export type PortfolioRangeKey = "24H" | "7D" | "30D" | "All";

/** 档位 chip 的顺序（照稿）。 */
export const PORTFOLIO_RANGE_KEYS: ReadonlyArray<PortfolioRangeKey> = ["24H", "7D", "30D", "All"];

/** 稿的默认档：打开即看月度表现。 */
export const DEFAULT_PORTFOLIO_RANGE: PortfolioRangeKey = "30D";

export interface PortfolioRangeOptions {
  /** 区间档位（24H / 7D / 30D / All，官方同序）。 */
  readonly keys: ReadonlyArray<PortfolioRangeKey>;
  /** 打开即看的默认档。 */
  readonly defaultRange: PortfolioRangeKey;
}

/** 区间档位与默认档（两壳 Account 页与个人主页的 chip 行照此枚举）。 */
export const PORTFOLIO_RANGE_OPTIONS: PortfolioRangeOptions = {
  keys: PORTFOLIO_RANGE_KEYS,
  defaultRange: DEFAULT_PORTFOLIO_RANGE,
};

const RANGE_BY_KEY: Record<PortfolioRangeKey, PortfolioHistoryRange> = {
  "24H": "day",
  "7D": "week",
  "30D": "month",
  All: "allTime",
};

/** 所选档的快照；历史未到（`undefined`）或该档缺席（HL 未回该窗口）时 `undefined`，不拿别的档顶替。 */
export function rangeSnapshotOf(
  history: ReadonlyArray<PortfolioHistorySnapshot> | undefined,
  rangeKey: PortfolioRangeKey,
): PortfolioHistorySnapshot | undefined {
  const range = RANGE_BY_KEY[rangeKey];
  return history?.find((s) => s.range === range);
}

/** 所选档的窗口摘要（Range PnL / Max Drawdown / Volume 全出自同一份快照）；历史未到或该档缺席 ⇒ undefined。 */
export function rangeSummaryOf(
  history: ReadonlyArray<PortfolioHistorySnapshot> | undefined,
  rangeKey: PortfolioRangeKey,
): PortfolioHistorySummary | undefined {
  return portfolioHistorySummaryOf(rangeSnapshotOf(history, rangeKey));
}
