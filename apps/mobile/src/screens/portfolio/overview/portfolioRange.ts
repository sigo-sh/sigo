// Account · Portfolio 子视图的区间名（SIGLA-1060 → SIGLA-1062）。档位表 / 所选档快照与摘要在
// `@sigla/portfolio`（两壳个人主页共用，SIGLA-2089）；这里只留需要 i18n 的区间名。
import { useLingui } from "@lingui/react/macro";

import type { PortfolioRangeKey } from "@sigla/portfolio";

/**
 * 区间名照稿：档名本身（`24H` / `7D` / `30D`，与档位 chip 同一组数位符号、不译），
 * 唯 All 档写全「All time」——单个 `All` 读不出是「全部时间」。
 */
export function useRangeName(rangeKey: PortfolioRangeKey): string {
  const { t } = useLingui();
  return rangeKey === "All" ? t`All time` : rangeKey;
}
