/**
 * 涨跌榜（mobile 统一搜索空态，SIGLA-2080）。成员 = All tab（Perps + Spot、遵守 Strict、
 * 不含 Outcome——Outcome 没有 24h 涨跌，也不在 All 里）。
 *
 * 四档：
 * - Gainers / Losers：只收涨 / 跌的市场（0 与缺失不上榜），排序同排序预设的比较器；
 * - Volume：成交额降序；
 * - New：按上架顺序（{@link SelectorListingOrder}）。各 universe 的下标互不可比，故先在各自 universe 里
 *   排出「新旧名次」（最新 = 0），再按名次交错，同名次成交额高的在前。
 */
import type { SelectorFacets, SelectorListingOrder } from "../facets/selectorFacets";
import { isInMainTab } from "./membership";
import { compareBySortPreset, compareVolumeThenKey } from "./ordering";

export const MARKET_TOP_MOVER_MODES = ["gainers", "losers", "volume", "new"] as const;
export type MarketTopMoverMode = (typeof MARKET_TOP_MOVER_MODES)[number];

export interface SelectTopMoversInput {
  readonly mode: MarketTopMoverMode;
  readonly strict: boolean;
  readonly limit: number;
}

function listingOrderOf(facets: SelectorFacets): SelectorListingOrder | null {
  return facets.kind === "outcome" ? null : facets.listingOrder;
}

/** 每行在自己 universe 里的新旧名次（0 = 最新）。 */
function recencyRanks(rows: ReadonlyArray<SelectorFacets>): ReadonlyMap<string, number> {
  const byUniverse = new Map<string, SelectorFacets[]>();
  for (const row of rows) {
    const order = listingOrderOf(row);
    if (order === null) continue;
    const group = byUniverse.get(order.universe) ?? [];
    group.push(row);
    byUniverse.set(order.universe, group);
  }
  const ranks = new Map<string, number>();
  for (const group of byUniverse.values()) {
    group
      .sort(
        (left, right) =>
          (listingOrderOf(right)?.ordinal ?? 0) - (listingOrderOf(left)?.ordinal ?? 0),
      )
      .forEach((row, index) => ranks.set(row.key, index));
  }
  return ranks;
}

function newest<Facets extends SelectorFacets>(rows: ReadonlyArray<Facets>): Facets[] {
  const ranks = recencyRanks(rows);
  const rankOf = (row: Facets) => ranks.get(row.key) ?? Number.MAX_SAFE_INTEGER;
  return [...rows].sort(
    (left, right) => rankOf(left) - rankOf(right) || compareVolumeThenKey(left, right),
  );
}

function hasChange(row: SelectorFacets, sign: 1 | -1): boolean {
  const change = row.metrics.priceChange24h;
  return change !== null && Number.isFinite(change) && Math.sign(change) === sign;
}

export function selectTopMovers<Facets extends SelectorFacets>(
  rows: ReadonlyArray<Facets>,
  { mode, strict, limit }: SelectTopMoversInput,
): ReadonlyArray<Facets> {
  const members = rows.filter((row) => isInMainTab(row, "all", { strict }));
  let ordered: Facets[];
  switch (mode) {
    case "gainers":
      ordered = members.filter((row) => hasChange(row, 1)).sort(compareBySortPreset("gainers"));
      break;
    case "losers":
      ordered = members.filter((row) => hasChange(row, -1)).sort(compareBySortPreset("losers"));
      break;
    case "volume":
      ordered = members
        .filter((row) => row.metrics.volume24h !== null)
        .sort(compareBySortPreset("volume"));
      break;
    case "new":
      ordered = newest(members);
      break;
  }
  return ordered.slice(0, limit);
}
