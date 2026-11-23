/**
 * Selector Entry：各 context 实现的选择器端口（依赖倒置，ADR-0142 §2 不变；适配者见 ADR-0179）。
 *
 * perps / spot / outcome 各自把读模型投影成 entry——facets 是本包认识的判定 / 排序事实，ticker 是
 * 选择器展示要读的窄行情值（BigNumber，格式化归壳）。各 context 可在此之上加自己的字段（市场实体、
 * 定位串……），本包只读 `facets`。
 */
import type { SelectorFacets } from "./selectorFacets";

export interface SelectorEntry<Facets extends SelectorFacets, Ticker> {
  readonly facets: Facets;
  readonly ticker: Ticker;
}

/** `use<Kind>SelectorEntries` 的统一返回形：从未就绪过时 `entries` 为空且 `isLoading` 如实为 true。 */
export interface SelectorEntries<Entry> {
  readonly entries: ReadonlyArray<Entry>;
  readonly isLoading: boolean;
}

/**
 * 按 `facets.kind` 收窄 entry 联合（TypeScript 不按嵌套判别字段收窄外层联合）。壳拼接三个 context 的
 * entry 后用它分派 display 投影。
 */
export function isSelectorEntryKind<
  Entry extends SelectorEntry<SelectorFacets, unknown>,
  Kind extends SelectorFacets["kind"],
>(entry: Entry, kind: Kind): entry is Extract<Entry, { readonly facets: { readonly kind: Kind } }> {
  return entry.facets.kind === kind;
}
