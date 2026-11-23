/**
 * Markets 页的纯语义：分类 × 视图、Funding 可用性、Movers 挑选、Funding 行跟随分类筛选。
 * 分类成员 / 排序 / 搜索全部归 `@sigla/market-selector`（ADR-0142），这里只拼页面特有的那几条。
 */
import {
  isInMainTab,
  sortBySortPreset,
  type MarketSelectorSortPreset,
  type SelectorFacets,
} from "@sigla/market-selector";
import type { FundingComparisonRow } from "@sigla/perps";

import type { MarketsTab, MarketsView } from "./marketsSearch";

/** Spot / Outcome 没有资金费率，Funding 视图对它们不可用。 */
export function isFundingViewAvailable(tab: MarketsTab): boolean {
  return tab !== "spot" && tab !== "outcome";
}

/** Funding 不可用的分类回落 Overview（不改 URL 里的视图偏好，切回可用分类仍是 Funding）。 */
export function resolveMarketsView(tab: MarketsTab, view: MarketsView): MarketsView {
  return view === "funding" && !isFundingViewAvailable(tab) ? "overview" : view;
}

export type MoverKind = Extract<
  MarketSelectorSortPreset,
  "volume" | "gainers" | "losers" | "openInterest"
>;

/** 卡片顺序：Most traded / Top gainer / Top loser / Highest open interest。 */
const MOVER_KINDS: ReadonlyArray<MoverKind> = ["volume", "gainers", "losers", "openInterest"];

export interface Mover<Row extends SelectorFacets> {
  readonly kind: MoverKind;
  readonly row: Row;
}

/**
 * Movers：All 口径（Strict）的 perp 池里，每个排序预设取首行。排序与缺失沉底归选择器比较器，
 * 页面不自己排；池空则整条不出。
 */
export function pickMovers<Row extends SelectorFacets>(
  rows: ReadonlyArray<Row>,
): ReadonlyArray<Mover<Row>> {
  const pool = rows.filter(
    (row) => row.kind === "perp" && isInMainTab(row, "all", { strict: true }),
  );
  return MOVER_KINDS.flatMap((kind) => {
    const [first] = sortBySortPreset(pool, kind);
    return first === undefined ? [] : [{ kind, row: first }];
  });
}

/**
 * 分类计数：Favorites / All / Crypto / TradFi / Spot 走选择器成员口径（Strict），Outcome 是卡片数
 * （outcome 不进选择器行，走自己的读模型）。
 */
export function tabCounts(
  rows: ReadonlyArray<SelectorFacets>,
  outcomeCount: number,
): Readonly<Record<MarketsTab, number>> {
  const count = (tab: MarketsTab) =>
    rows.filter((row) => isInMainTab(row, tab, { strict: true })).length;
  return {
    favorites: count("favorites"),
    all: count("all"),
    crypto: count("crypto"),
    tradfi: count("tradfi"),
    spot: count("spot"),
    outcome: outcomeCount,
  };
}

/** Funding 视图换列不换行：跟随分类筛选，只保留当前分类里的 perp coin。 */
export function fundingRowsForCoins(
  rows: ReadonlyArray<FundingComparisonRow>,
  coins: ReadonlySet<string>,
): ReadonlyArray<FundingComparisonRow> {
  return rows.filter((row) => coins.has(row.coin));
}
