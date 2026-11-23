/**
 * 选择器视图词表：一级 tab、全局搜索态、排序预设、列模板（spec §1.1 / §5 / §6）。
 * 只有语义键，没有显示文本——文案由壳按键翻译。
 */

/** 一级 tab，顺序即展示顺序（spec §1.1）。 */
export const MARKET_SELECTOR_MAIN_TABS = [
  "favorites",
  "all",
  "crypto",
  "tradfi",
  "spot",
  "outcome",
] as const;
export type MarketSelectorMainTab = (typeof MARKET_SELECTOR_MAIN_TABS)[number];

/** 有二级子类的一级 tab。 */
export const MARKET_SELECTOR_SUB_TAB_GROUPS = ["crypto", "tradfi", "spot", "outcome"] as const;
export type MarketSelectorSubTabGroup = (typeof MARKET_SELECTOR_SUB_TAB_GROUPS)[number];

/** 每组子类的第一项，恒在。 */
export const ALL_SUB_TAB = "all";

/** 关键词非空即进入全局搜索态，忽略当前 tab（spec §4）。 */
export type MarketSelectorView = MarketSelectorMainTab | "search";

/** 排序预设 = 排序键 + 方向（spec §5）。 */
export const MARKET_SELECTOR_SORT_PRESETS = [
  "volume",
  "gainers",
  "losers",
  "openInterest",
] as const;
export type MarketSelectorSortPreset = (typeof MARKET_SELECTOR_SORT_PRESETS)[number];

export const DEFAULT_SORT_PRESET: MarketSelectorSortPreset = "volume";

/** 混排视图：跨市场类型的聚合列表（All / Favorites / 搜索）。行内要显示市场类型徽章，没有 OI 列。 */
export function isMixedView(view: MarketSelectorView): boolean {
  return view === "all" || view === "favorites" || view === "search";
}

/** 该视图可选的排序预设。混排视图没有 OI 列，不提供 `openInterest`。 */
export function sortPresetsForView(
  view: MarketSelectorView,
): ReadonlyArray<MarketSelectorSortPreset> {
  return isMixedView(view)
    ? MARKET_SELECTOR_SORT_PRESETS.filter((preset) => preset !== "openInterest")
    : MARKET_SELECTOR_SORT_PRESETS;
}

/**
 * 当前视图下生效的预设：偏好里的预设该视图不提供时回落默认。
 * 只影响当轮排序，不回写偏好——切回 Crypto 仍是 OI 排序。
 */
export function resolveSortPreset(
  view: MarketSelectorView,
  preferred: MarketSelectorSortPreset,
): MarketSelectorSortPreset {
  return sortPresetsForView(view).includes(preferred) ? preferred : DEFAULT_SORT_PRESET;
}

/** 列语义键（spec §6）。`market` 是名称 + 徽章格。 */
export type MarketSelectorColumn =
  | "market"
  | "lastPrice"
  | "chance"
  | "change24h"
  | "funding8h"
  | "volume24h"
  | "openInterest"
  | "marketCap"
  | "expiry";

export interface ColumnTemplateOptions {
  /** outcome 读模型有到期字段时才出 Expiry 列（spec §6）；默认没有。 */
  readonly outcomeExpiry?: boolean;
}

// 列模板取模块级常量：同一视图每次 `selectMarkets` 交回同一引用，壳的行组件据此跳过重渲（ADR-0151 决策 1）。
const MIXED_COLUMNS: ReadonlyArray<MarketSelectorColumn> = [
  "market",
  "lastPrice",
  "change24h",
  "volume24h",
];
const PERP_CATEGORY_COLUMNS: ReadonlyArray<MarketSelectorColumn> = [
  "market",
  "lastPrice",
  "change24h",
  "funding8h",
  "volume24h",
  "openInterest",
];
const SPOT_COLUMNS: ReadonlyArray<MarketSelectorColumn> = [
  "market",
  "lastPrice",
  "change24h",
  "volume24h",
  "marketCap",
];
const OUTCOME_COLUMNS: ReadonlyArray<MarketSelectorColumn> = [
  "market",
  "chance",
  "volume24h",
  "openInterest",
];
const OUTCOME_COLUMNS_WITH_EXPIRY: ReadonlyArray<MarketSelectorColumn> = [
  ...OUTCOME_COLUMNS,
  "expiry",
];

/** 各视图的列模板（spec §6）。混排视图里 Outcome 行的 Last Price 格显示领先项概率、24h 格显示 `—`，由壳渲染。 */
export function columnsForView(
  view: MarketSelectorView,
  options: ColumnTemplateOptions = {},
): ReadonlyArray<MarketSelectorColumn> {
  switch (view) {
    case "all":
    case "favorites":
    case "search":
      return MIXED_COLUMNS;
    case "crypto":
    case "tradfi":
      return PERP_CATEGORY_COLUMNS;
    case "spot":
      return SPOT_COLUMNS;
    case "outcome":
      return options.outcomeExpiry === true ? OUTCOME_COLUMNS_WITH_EXPIRY : OUTCOME_COLUMNS;
  }
}

/** 预设对应的表头列（web 高亮用；mobile 两行式的次指标也据此在成交额 / OI 间切换）。 */
export function sortColumnOf(preset: MarketSelectorSortPreset): MarketSelectorColumn {
  switch (preset) {
    case "volume":
      return "volume24h";
    case "gainers":
    case "losers":
      return "change24h";
    case "openInterest":
      return "openInterest";
  }
}

/**
 * web 点表头 → 新预设（spec §5）。「24h 涨跌」表头在 gainers / losers 之间切换；
 * 其余可排序表头直接选中对应预设；不可排序的列返回 `null`。
 */
export function sortPresetForColumnClick(
  column: MarketSelectorColumn,
  current: MarketSelectorSortPreset,
): MarketSelectorSortPreset | null {
  switch (column) {
    case "volume24h":
      return "volume";
    case "openInterest":
      return "openInterest";
    case "change24h":
      return current === "gainers" ? "losers" : "gainers";
    default:
      return null;
  }
}

/** Strict 开关只在 All 与 Spot tab 露出；同一个值也约束全局搜索（spec §7，ADR-0143）。 */
export function showsStrictToggle(view: MarketSelectorView): boolean {
  return view === "all" || view === "spot";
}
