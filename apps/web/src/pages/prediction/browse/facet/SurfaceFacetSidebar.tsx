import type { ReactElement } from "react";

import type { SurfaceKey } from "@sigla/prediction";

import { FacetSidebar, type FacetSidebarItem } from "./FacetSidebar";
import { useSurfaceFacetLabels } from "./surfaceFacetCopy";
import { SURFACE_FACET_ALL_SLUG, SURFACE_FACETS } from "./surfaceFacets";

interface SurfaceFacetSidebarProps {
  /** 当前面（registry key，= URL path 段）。 */
  readonly category: SurfaceKey;
  /** 当前单选 facet slug；`undefined` = 「All」（无 facet 段）。 */
  readonly activeFacet: string | undefined;
  /** 各档计数（BFF `facets`，含 `all`）；`undefined` = 尚未加载（显 `—`，侧栏仍常驻可切走）。 */
  readonly counts: Readonly<Record<string, number>> | undefined;
}

/** 计数展示：加载中（counts 缺）→ `—`；否则显数字（含 0，空档诚实不藏）。 */
function countLabel(counts: SurfaceFacetSidebarProps["counts"], slug: string): string {
  if (counts === undefined) return "—";
  return String(counts[slug] ?? 0);
}

/**
 * SurfaceFacetSidebar — 纯浏览面左侧 facet 单选侧栏（ADR-0077 D2）。= 通用脊柱 `FacetSidebar`（ADR-0075 D1）
 * 的**统一适配**（取代 `TechFacetSidebar`/`CultureFacetSidebar` twin）：把该面 curated 清单（`SURFACE_FACETS[category]`
 * + labels）+ BFF 计数装成脊柱数据。纯浏览面无两层树（weather 才有）、无 crypto 的 type 正交维 ⇒ `search.type` 恒
 * `undefined`。
 */
export function SurfaceFacetSidebar({
  category,
  activeFacet,
  counts,
}: SurfaceFacetSidebarProps): ReactElement {
  const label = useSurfaceFacetLabels();

  const toItem = (facet: (typeof SURFACE_FACETS)[SurfaceKey][number]): FacetSidebarItem => ({
    slug: facet.slug,
    label: label(facet.slug),
    icon: facet.icon,
    count: countLabel(counts, facet.slug),
  });

  return (
    <FacetSidebar
      testIdPrefix={category}
      ariaLabel={`${category} filters`}
      category={category}
      allItem={{
        label: label(SURFACE_FACET_ALL_SLUG),
        count: countLabel(counts, SURFACE_FACET_ALL_SLUG),
      }}
      groups={[{ items: SURFACE_FACETS[category].map(toItem) }]}
      activeSlug={activeFacet}
      // 纯浏览面无自由文本搜索、无 type 第二维 ⇒ 两者恒 undefined。
      search={{ q: undefined, type: undefined }}
    />
  );
}
