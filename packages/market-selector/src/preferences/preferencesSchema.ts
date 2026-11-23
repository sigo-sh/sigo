/**
 * 选择器偏好 schema（spec §7 / §8）：一级 tab、各一级下的子类、排序预设、Strict 开关，按设备记住。
 * 偏好全局共享，不按网络隔离；子类在当轮派生不出来时由 `resolveSubTab` 临时回落，不改这里的值。
 */
import {
  ALL_SUB_TAB,
  DEFAULT_SORT_PRESET,
  MARKET_SELECTOR_MAIN_TABS,
  MARKET_SELECTOR_SORT_PRESETS,
  type MarketSelectorMainTab,
  type MarketSelectorSortPreset,
  type MarketSelectorSubTabGroup,
} from "../core/views";
import {
  CRYPTO_SUB_CLASSES,
  TRADFI_SUB_CLASSES,
  type CryptoSubClass,
  type TradfiSubClass,
} from "../facets/selectorFacets";

export const MARKET_SELECTOR_PREFERENCES_VERSION = 1;

export interface MarketSelectorSubTabs {
  readonly crypto: typeof ALL_SUB_TAB | CryptoSubClass;
  readonly tradfi: typeof ALL_SUB_TAB | TradfiSubClass;
  /** `all` 或计价币符号（从数据派生，不设名单）。 */
  readonly spot: string;
  /** `all` 或 outcome `categoryKey`（从数据派生，不设名单）。 */
  readonly outcome: string;
}

export interface MarketSelectorPreferences {
  readonly mainTab: MarketSelectorMainTab;
  readonly subTabs: MarketSelectorSubTabs;
  readonly sortPreset: MarketSelectorSortPreset;
  /** 全局 Strict 模式，默认开；All / Spot tab 共享同一个值，也约束全局搜索（ADR-0143）。 */
  readonly strict: boolean;
}

/** 首次打开：All + volume，Strict 开（spec §7）。 */
export const DEFAULT_MARKET_SELECTOR_PREFERENCES: MarketSelectorPreferences = {
  mainTab: "all",
  subTabs: { crypto: ALL_SUB_TAB, tradfi: ALL_SUB_TAB, spot: ALL_SUB_TAB, outcome: ALL_SUB_TAB },
  sortPreset: DEFAULT_SORT_PRESET,
  strict: true,
};

const MAIN_TABS: ReadonlySet<string> = new Set(MARKET_SELECTOR_MAIN_TABS);
const SORT_PRESETS: ReadonlySet<string> = new Set(MARKET_SELECTOR_SORT_PRESETS);
const CRYPTO_SUB_TABS: ReadonlySet<string> = new Set([ALL_SUB_TAB, ...CRYPTO_SUB_CLASSES]);
const TRADFI_SUB_TABS: ReadonlySet<string> = new Set([ALL_SUB_TAB, ...TRADFI_SUB_CLASSES]);
/** 数据派生的子类键只做形状校验：计价币符号 / outcome categoryKey 都是短 ASCII 标识符。 */
const DATA_SUB_TAB_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeMember<Value extends string>(
  value: unknown,
  options: ReadonlySet<string>,
  fallback: Value,
): Value {
  return typeof value === "string" && options.has(value) ? (value as Value) : fallback;
}

function normalizeDataSubTab(value: unknown): string {
  return typeof value === "string" && DATA_SUB_TAB_PATTERN.test(value) ? value : ALL_SUB_TAB;
}

function isValidSubTab(group: MarketSelectorSubTabGroup, value: string): boolean {
  switch (group) {
    case "crypto":
      return CRYPTO_SUB_TABS.has(value);
    case "tradfi":
      return TRADFI_SUB_TABS.has(value);
    case "spot":
    case "outcome":
      return DATA_SUB_TAB_PATTERN.test(value);
  }
}

/**
 * 不可信快照 → 合法偏好。整体不是对象或 `version` 不是 1 → 首次默认；
 * 结构对了但个别字段非法 → 该字段回默认，其余保留。
 */
export function normalizeMarketSelectorPreferences(candidate: unknown): MarketSelectorPreferences {
  if (!isRecord(candidate) || candidate["version"] !== MARKET_SELECTOR_PREFERENCES_VERSION) {
    return DEFAULT_MARKET_SELECTOR_PREFERENCES;
  }
  const subTabs = isRecord(candidate["subTabs"]) ? candidate["subTabs"] : {};
  const defaults = DEFAULT_MARKET_SELECTOR_PREFERENCES;
  return {
    mainTab: normalizeMember(candidate["mainTab"], MAIN_TABS, defaults.mainTab),
    subTabs: {
      crypto: normalizeMember(subTabs["crypto"], CRYPTO_SUB_TABS, defaults.subTabs.crypto),
      tradfi: normalizeMember(subTabs["tradfi"], TRADFI_SUB_TABS, defaults.subTabs.tradfi),
      spot: normalizeDataSubTab(subTabs["spot"]),
      outcome: normalizeDataSubTab(subTabs["outcome"]),
    },
    sortPreset: normalizeMember(candidate["sortPreset"], SORT_PRESETS, defaults.sortPreset),
    // 由 `spotStrict` 原地改名、不迁移：旧存量读不到 `strict` 即回默认（ADR-0143 §5）。
    strict: typeof candidate["strict"] === "boolean" ? candidate["strict"] : defaults.strict,
  };
}

/** 持久化形状：`{ version: 1, mainTab, subTabs, sortPreset, strict }`。 */
export function serializeMarketSelectorPreferences(preferences: MarketSelectorPreferences): string {
  return JSON.stringify({ version: MARKET_SELECTOR_PREFERENCES_VERSION, ...preferences });
}

/** 切一级 tab 不动子类：每个一级 tab 各自记住自己的子类（spec §7）。 */
export function withMainTab(
  preferences: MarketSelectorPreferences,
  mainTab: MarketSelectorMainTab,
): MarketSelectorPreferences {
  return MAIN_TABS.has(mainTab) ? { ...preferences, mainTab } : preferences;
}

/** 非法子类值原样忽略（返回原偏好）。 */
export function withSubTab(
  preferences: MarketSelectorPreferences,
  group: MarketSelectorSubTabGroup,
  value: string,
): MarketSelectorPreferences {
  return isValidSubTab(group, value)
    ? { ...preferences, subTabs: { ...preferences.subTabs, [group]: value } }
    : preferences;
}

export function withSortPreset(
  preferences: MarketSelectorPreferences,
  sortPreset: MarketSelectorSortPreset,
): MarketSelectorPreferences {
  return SORT_PRESETS.has(sortPreset) ? { ...preferences, sortPreset } : preferences;
}

export function withStrict(
  preferences: MarketSelectorPreferences,
  strict: boolean,
): MarketSelectorPreferences {
  return { ...preferences, strict };
}
