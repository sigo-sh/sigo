/**
 * 排序预设与全局搜索（spec §4 / §5）。两壳共用同一个比较器，保证同一份数据顺序逐项一致。
 *
 * 规则：
 * - 缺失指标（`null` / 非有限值）在任何方向下都沉底；
 * - 指标是 `number`（ADR-0151 决策 2），比较器只做 number 比较，不碰 BigNumber；
 * - 同值按 24h 成交额降序，再按 `key` 字典序兜底（结果与输入顺序无关）；
 * - 收藏不置顶——排序只看指标。
 */
import type { SelectorFacets, SelectorMetric, SelectorMetrics } from "../facets/selectorFacets";
import { isSelectorListed, passesStrict } from "./membership";
import type { MarketSelectorSortPreset } from "./views";

type Direction = "asc" | "desc";

const PRESET_ORDER: Readonly<
  Record<
    MarketSelectorSortPreset,
    { readonly metric: keyof SelectorMetrics; readonly direction: Direction }
  >
> = {
  volume: { metric: "volume24h", direction: "desc" },
  gainers: { metric: "priceChange24h", direction: "desc" },
  losers: { metric: "priceChange24h", direction: "asc" },
  openInterest: { metric: "openInterest", direction: "desc" },
};

/** 缺失沉底的指标比较；`direction` 只作用于两边都有值的情况。 */
function compareMetric(left: SelectorMetric, right: SelectorMetric, direction: Direction): number {
  // 壳经 `toSelectorMetric` 已把非有限值归 `null`；这里再兜一道，直接塞 NaN 也照样沉底。
  const hasLeft = left !== null && Number.isFinite(left);
  const hasRight = right !== null && Number.isFinite(right);
  if (!hasLeft && !hasRight) return 0;
  if (!hasLeft) return 1;
  if (!hasRight) return -1;
  if (left === right) return 0;
  const ascending = left < right ? -1 : 1;
  return direction === "asc" ? ascending : -ascending;
}

function compareKey(left: SelectorFacets, right: SelectorFacets): number {
  if (left.key === right.key) return 0;
  return left.key < right.key ? -1 : 1;
}

/** 同值兜底：成交额降序，再按 `key`（结果与输入顺序无关）。涨跌榜同口径复用。 */
export function compareVolumeThenKey(left: SelectorFacets, right: SelectorFacets): number {
  return (
    compareMetric(left.metrics.volume24h, right.metrics.volume24h, "desc") ||
    compareKey(left, right)
  );
}

export function compareBySortPreset(
  preset: MarketSelectorSortPreset,
): (left: SelectorFacets, right: SelectorFacets) => number {
  const { metric, direction } = PRESET_ORDER[preset];
  return (left, right) =>
    compareMetric(left.metrics[metric], right.metrics[metric], direction) ||
    compareVolumeThenKey(left, right);
}

/** 按预设排序；只改顺序，不改成员。 */
export function sortBySortPreset<Facets extends SelectorFacets>(
  facets: ReadonlyArray<Facets>,
  preset: MarketSelectorSortPreset,
): ReadonlyArray<Facets> {
  return [...facets].sort(compareBySortPreset(preset));
}

/** 搜索相关度档位，数字越小越靠前。 */
export type SearchMatchTier = 0 | 1 | 2;

export function normalizeSearchQuery(query: string): string {
  return query.trim().toLowerCase();
}

/** 关键词非空（trim 后）即进入全局搜索态。 */
export function isSearchQuery(query: string): boolean {
  return normalizeSearchQuery(query).length > 0;
}

/**
 * 单条记录的匹配档位：ticker 完全相等（0）> ticker 前缀（1）> 其他字段子串（2）；不匹配返回 `null`。
 * `normalizedQuery` 须已经过 {@link normalizeSearchQuery}。
 */
export function searchMatchTier(
  facets: SelectorFacets,
  normalizedQuery: string,
): SearchMatchTier | null {
  if (normalizedQuery.length === 0) return null;
  const ticker = facets.ticker.toLowerCase();
  if (ticker === normalizedQuery) return 0;
  if (ticker.startsWith(normalizedQuery)) return 1;
  if (ticker.includes(normalizedQuery)) return 2;
  return facets.searchTerms.some((term) => term.toLowerCase().includes(normalizedQuery)) ? 2 : null;
}

/**
 * 全局搜索：范围 = 上架的 Perps + Spot + Outcome 经 Strict 模式过滤，忽略当前 tab（ADR-0143）。
 * 范围内匹配的记录按档位、同档按 24h 成交额降序，单列表不分段。
 */
export function searchMarkets<Facets extends SelectorFacets>(
  facets: ReadonlyArray<Facets>,
  query: string,
  strict: boolean,
): ReadonlyArray<Facets> {
  const normalizedQuery = normalizeSearchQuery(query);
  if (normalizedQuery.length === 0) return [];
  return facets
    .filter((candidate) => isSelectorListed(candidate) && passesStrict(candidate, strict))
    .flatMap((candidate) => {
      const tier = searchMatchTier(candidate, normalizedQuery);
      return tier === null ? [] : [{ candidate, tier }];
    })
    .sort(
      (left, right) =>
        left.tier - right.tier || compareVolumeThenKey(left.candidate, right.candidate),
    )
    .map(({ candidate }) => candidate);
}
