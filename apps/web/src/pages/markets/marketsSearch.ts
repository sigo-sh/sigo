/**
 * Markets 路由的 search 契约（分类 × 视图）。独立成文件：非 lazy 路由文件要 import 它做
 * `validateSearch`，只许 server-safe 的轻依赖。
 */
import { MARKET_SELECTOR_MAIN_TABS, type MarketSelectorMainTab } from "@sigla/market-selector";

/** 分类 = 选择器的一级 tab（Favorites / All / Crypto / TradFi / Spot / Outcome），顺序即展示顺序。 */
export const MARKETS_TABS = MARKET_SELECTOR_MAIN_TABS;
export type MarketsTab = MarketSelectorMainTab;

export const MARKETS_VIEWS = ["overview", "funding"] as const;
export type MarketsView = (typeof MARKETS_VIEWS)[number];

export const DEFAULT_MARKETS_TAB: MarketsTab = "all";
export const DEFAULT_MARKETS_VIEW: MarketsView = "overview";

export interface MarketsSearch {
  readonly tab?: MarketsTab;
  readonly view?: MarketsView;
}

export function isMarketsTab(value: unknown): value is MarketsTab {
  return MARKETS_TABS.some((tab) => tab === value);
}

export function isMarketsView(value: unknown): value is MarketsView {
  return MARKETS_VIEWS.some((view) => view === value);
}

/** 非法值丢弃（回落默认），不报错——分享出去的旧链接不该白屏。 */
export function validateMarketsSearch(search: Record<string, unknown>): MarketsSearch {
  const { tab, view } = search;
  return {
    ...(isMarketsTab(tab) ? { tab } : {}),
    ...(isMarketsView(view) ? { view } : {}),
  };
}
