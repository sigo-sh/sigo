import type { VisiblePosition } from "@sigla/perps";
import type { AccountActivityPositionsPreferences } from "@sigla/portfolio";
import { filterAccountActivityRows } from "@sigla/portfolio/shell";

/**
 * 持仓的 Side / Market 筛选投影：`rows` 供 Market 下拉列选项，`visible` 是表格 / tab 计数 / Close All
 * 共用的那一份。未挂控件的轴、宿主不提供的 Active 已由 `effectiveAccountActivityPreferences` 归 all，
 * 这里不再判断。Market 选 Active 时按宿主当前市场（`activeMarketKey`，如 `perp:BTC`）收窄。
 */
export function projectActivityPositions(
  positions: ReadonlyArray<VisiblePosition>,
  preferences: Pick<AccountActivityPositionsPreferences, "side" | "market">,
  activeMarketKey: string | undefined,
) {
  const rows = positions.map((visible) => ({
    type: "perps" as const,
    side: visible.position.isLong ? ("buy" as const) : ("sell" as const),
    marketKey: `perp:${visible.position.coin}`,
    marketLabel: visible.market.displayName,
    marketFilterLabel: visible.market.filterLabel,
    visible,
  }));
  const visible = filterAccountActivityRows(rows, {
    side: preferences.side,
    market: preferences.market,
    activeMarketKey,
  }).map((row) => row.visible);
  // Market 收窄到单一市场时，Close All 弹窗据此提示「只列了这个市场」；Side 筛选由弹窗行列表自明。
  const filteredCoin = preferences.market === "all" ? undefined : visible[0]?.position.coin;
  return { rows, visible, filteredCoin };
}
