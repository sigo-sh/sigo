/** 搜索结果按市场种类分组（mobile 统一搜索的 Perps / Spot / Outcome 段，SIGLA-2080）。 */
import type { SelectorFacets } from "../facets/selectorFacets";

export interface MarketsByKind<Facets extends SelectorFacets> {
  readonly perp: ReadonlyArray<Extract<Facets, { readonly kind: "perp" }>>;
  readonly spot: ReadonlyArray<Extract<Facets, { readonly kind: "spot" }>>;
  readonly outcome: ReadonlyArray<Extract<Facets, { readonly kind: "outcome" }>>;
}

/** 搜索结果按 kind 分组（Perps / Spot / Outcome），组内保持输入顺序（相关度）。 */
export function groupMarketsByKind<Facets extends SelectorFacets>(
  rows: ReadonlyArray<Facets>,
): MarketsByKind<Facets> {
  const isKind =
    <Kind extends Facets["kind"]>(kind: Kind) =>
    (row: Facets): row is Extract<Facets, { readonly kind: Kind }> =>
      row.kind === kind;
  return {
    perp: rows.filter(isKind("perp")),
    spot: rows.filter(isKind("spot")),
    outcome: rows.filter(isKind("outcome")),
  };
}
