import type { ReactElement } from "react";

import { useCryptoFacetLabels } from "./cryptoFacetCopy";
import {
  CRYPTO_FACET_ALL_SLUG,
  CRYPTO_FACET_GROUPS,
  CRYPTO_FACETS,
  type CryptoFacetItem,
} from "./cryptoFacets";
import { FacetSidebar, type FacetSidebarGroup } from "./FacetSidebar";

interface CryptoFacetSidebarProps {
  /** 当前单选 facet slug；`undefined` = 「All」（无 facet 段）。 */
  readonly activeFacet: string | undefined;
  /** 各档计数（BFF `facets`，含 `all`）；`undefined` = 尚未加载（显 `—`，侧栏仍常驻可切走）。 */
  readonly counts: Readonly<Record<string, number>> | undefined;
  /**
   * 当前市场类型 pill（`?type=`）。**换 facet 时保留它** —— facet 与 type 是正交二维（PRD D3），
   * 切 coin/cadence 不该重置类型过滤（否则「Up/Down」选中态点「Ethereum」会丢掉类型轴，非正交）。
   */
  readonly activeType: string | undefined;
}

/** 计数展示：加载中（counts 缺）→ `—`；否则显数字（含 0，空档诚实不藏）。 */
function countLabel(counts: CryptoFacetSidebarProps["counts"], slug: string): string {
  if (counts === undefined) return "—";
  return String(counts[slug] ?? 0);
}

/**
 * CryptoFacetSidebar — crypto surface 左侧 facet 单选侧栏（票 05）。= 通用脊柱 `FacetSidebar`（ADR-0075 D1）
 * 的 crypto 适配：把 crypto 的 curated 清单（cadence/coin/board 三组 + labels + icons）+ BFF 计数装成脊柱
 * 数据，交给通用组件渲染。crypto 专属 = 分组策展 + type 正交维（换 facet 保留 `?type=`）。
 */
export function CryptoFacetSidebar({
  activeFacet,
  counts,
  activeType,
}: CryptoFacetSidebarProps): ReactElement {
  const label = useCryptoFacetLabels();

  const groups: FacetSidebarGroup[] = CRYPTO_FACET_GROUPS.map((group) => ({
    items: CRYPTO_FACETS.flatMap((item: CryptoFacetItem) =>
      item.group === group
        ? [
            {
              slug: item.slug,
              label: label(item.slug),
              icon: item.icon,
              count: countLabel(counts, item.slug),
            },
          ]
        : [],
    ),
  }));

  return (
    <FacetSidebar
      testIdPrefix="crypto"
      ariaLabel="Crypto filters"
      category="crypto"
      allItem={{
        label: label(CRYPTO_FACET_ALL_SLUG),
        count: countLabel(counts, CRYPTO_FACET_ALL_SLUG),
      }}
      groups={groups}
      activeSlug={activeFacet}
      // 换 facet 保留 type（正交二维）；q 恒 undefined（surface 无自由文本搜索）。
      search={{ q: undefined, type: activeType }}
    />
  );
}
