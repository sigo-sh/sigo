// Positions 的 Side / Market 筛选投影（SIGLA-989）——与 Open Orders / 历史表同一条原则：行身份（`perp:<coin>`）、
// 筛选谓词、Market 选项与「筛没了 vs 本来就没有持仓」的判据归内核，壳只喂偏好、画卡。
import type { VisiblePosition } from "@sigla/perps";

import type { AccountActivityPositionsPreferences } from "./accountActivityPreferences";
import {
  activityMarketOptions,
  filterAccountActivityRows,
  type AccountActivityMarketOption,
  type AccountActivityRowIdentity,
} from "./accountActivityProjection";

export type AccountPositionRow = AccountActivityRowIdentity & VisiblePosition;

export interface AccountPositionsProjection {
  /** 筛选后的可见持仓，保留输入顺序；tab 计数与卡片共用这一份。 */
  readonly visibleRows: ReadonlyArray<AccountPositionRow>;
  /** 有生效筛选、确有持仓、但筛完零命中。 */
  readonly isFilteredEmpty: boolean;
  /** 从未过滤的全量行派生。 */
  readonly marketOptions: ReadonlyArray<AccountActivityMarketOption>;
}

export function projectAccountPositions(
  positions: ReadonlyArray<VisiblePosition>,
  preferences: Pick<AccountActivityPositionsPreferences, "side" | "market">,
): AccountPositionsProjection {
  const rows: ReadonlyArray<AccountPositionRow> = positions.map((visible) => ({
    type: "perps",
    side: visible.position.isLong ? "buy" : "sell",
    marketKey: `perp:${visible.market.coin}`,
    marketLabel: visible.market.displayName,
    marketFilterLabel: visible.market.filterLabel,
    ...visible,
  }));
  const visibleRows = filterAccountActivityRows(rows, {
    side: preferences.side,
    market: preferences.market,
  });
  const hasActiveFilters = preferences.side !== "all" || preferences.market !== "all";
  return {
    visibleRows,
    isFilteredEmpty: hasActiveFilters && rows.length > 0 && visibleRows.length === 0,
    marketOptions: activityMarketOptions(rows),
  };
}
