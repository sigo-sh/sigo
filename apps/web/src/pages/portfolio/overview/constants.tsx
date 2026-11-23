// Portfolio 壳内的静态配置：时间窗→perps 专属 history range 映射。
import type { PortfolioHistoryRange } from "@sigla/portfolio";

import type { ChartRange } from "../types";

/**
 * scope=Perps 时，时间窗要换成 perps 专属档位；全账户 scope 直接用同名档位
 * （`ChartRange`/`PerformanceRange` 已与 `PortfolioHistoryRange` 的非 perp 档同值，见 `../types.ts`）。
 */
export const CHART_RANGE_TO_PERPS_HISTORY_RANGE: Record<ChartRange, PortfolioHistoryRange> = {
  day: "perpDay",
  week: "perpWeek",
  month: "perpMonth",
  allTime: "perpAllTime",
};
