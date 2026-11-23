import type { ReactElement } from "react";

import { FacetSidebar, type FacetSidebarItem } from "./FacetSidebar";
import { useWeatherFacetLabels } from "./weatherFacetCopy";
import { WEATHER_FACET_ALL_SLUG, WEATHER_FACETS, type WeatherFacetItem } from "./weatherFacets";

interface WeatherFacetSidebarProps {
  /** 当前单选 facet slug；`undefined` = 「All」（无 facet 段）。 */
  readonly activeFacet: string | undefined;
  /** 各档计数（BFF `facets`，含 `all`）；`undefined` = 尚未加载（显 `—`，侧栏仍常驻可切走）。 */
  readonly counts: Readonly<Record<string, number>> | undefined;
}

/** 计数展示：加载中（counts 缺）→ `—`；否则显数字（含 0，空档诚实不藏）。 */
function countLabel(counts: WeatherFacetSidebarProps["counts"], slug: string): string {
  if (counts === undefined) return "—";
  return String(counts[slug] ?? 0);
}

/**
 * WeatherFacetSidebar — weather surface 左侧 facet 单选侧栏（票 03）。= 通用脊柱 `FacetSidebar`
 * （ADR-0075 D1）的 weather 适配：把 weather curated 清单（含 Temperature 两层树 + labels + icons）+ BFF
 * 计数装成脊柱数据。weather 无 crypto 的 type 正交维 ⇒ `search.type` 恒 `undefined`。
 */
export function WeatherFacetSidebar({
  activeFacet,
  counts,
}: WeatherFacetSidebarProps): ReactElement {
  const label = useWeatherFacetLabels();

  const toItem = (facet: WeatherFacetItem): FacetSidebarItem => ({
    slug: facet.slug,
    label: label(facet.slug),
    icon: facet.icon,
    count: countLabel(counts, facet.slug),
    ...(facet.children ? { children: facet.children.map(toItem) } : {}),
  });

  return (
    <FacetSidebar
      testIdPrefix="weather"
      ariaLabel="Weather filters"
      category="weather"
      allItem={{
        label: label(WEATHER_FACET_ALL_SLUG),
        count: countLabel(counts, WEATHER_FACET_ALL_SLUG),
      }}
      groups={[{ items: WEATHER_FACETS.map(toItem) }]}
      activeSlug={activeFacet}
      // weather 无自由文本搜索、无 type 第二维 ⇒ 两者恒 undefined。
      search={{ q: undefined, type: undefined }}
    />
  );
}
