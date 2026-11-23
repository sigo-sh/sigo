import { Fragment, type ReactElement } from "react";
import { Link, useParams } from "@tanstack/react-router";
import { LayoutGrid } from "lucide-react";

import { cn } from "@sigla/uikit";

import type { FacetSidebarGroup, FacetSidebarItem } from "./compactFacetNavigation";
import { CompactFacetRail } from "./CompactFacetRail";

export type { FacetSidebarGroup, FacetSidebarItem } from "./compactFacetNavigation";

interface FacetSidebarProps {
  /** 各面前缀（`crypto` / `weather`）：sidebar / all / item 的 `data-testid` + aria-label 由它派生。 */
  readonly testIdPrefix: string;
  readonly ariaLabel: string;
  /** 分类 path 段（`crypto` / `weather`）——All → `/prediction/<category>`、item → `/prediction/<category>/<slug>`。 */
  readonly category: string;
  /** 「All」档的展示（label + 已格式化 count）。 */
  readonly allItem: { readonly label: string; readonly count: string };
  /** 分组列表（按渲染顺序；组间分隔线）。 */
  readonly groups: readonly FacetSidebarGroup[];
  /** 当前选中 slug；`undefined` = 「All」（无 facet 段）。 */
  readonly activeSlug: string | undefined;
  /**
   * 换 facet 时**保留**的 search 参（各面正交维，如 crypto 的 `?type=`）。原样透传给每个 `<Link search>`
   * ——facet 与这些维正交，切档不该重置它们。形状 = `/prediction/$category[/$facet]` 路由的 search schema
   * （`validateSearch` → `{q, type}`）；weather 无 type 维，`type` 传 `undefined` 即可。
   */
  readonly search: { readonly q: string | undefined; readonly type: string | undefined };
}

const ALL_SLUG = "all";

/** 一行 facet 的 class：`on` = 选中态，`depth` = 树层级（0 常规 / 1 子档缩进）。 */
const rowClass = (on: boolean, depth: number) =>
  cn(
    "flex h-[34px] w-full items-center gap-2.5 rounded-container pr-2.5 text-label transition-colors",
    // 子档缩进（一层树，ADR-0075 D4）：depth 0 常规 px、depth 1 加左内边距形成层次。
    depth === 0 ? "pl-2.5" : "pl-[30px]",
    on
      ? "bg-fill-2 text-foreground font-bold"
      : "text-muted-foreground hover:text-foreground font-semibold",
  );

/**
 * FacetSidebar — facet 浏览面左侧单选侧栏的**通用脊柱**（ADR-0075 D1；crypto/weather 复用）。
 *
 * 纯展示、数据驱动：「All」+ 若干分组（分隔线隔开），每档 = 图标 + label + 真实计数、单选高亮。每档是真
 * `<Link>` 锚点（原生路由 + 真 href）：All → `/prediction/<category>`、facet → `/prediction/<category>/<slug>`。
 * 样式走 uikit token（ADR-0061，不照搬稿 inline style / 写死 hex）。侧栏**常驻**——加载/失败/空档下也在。
 * labels/icons/counts/顺序全由各面 curated 后传入（分层：展示策展归壳的 `<x>Facets.ts` + copy）。
 */
export function FacetSidebar({
  testIdPrefix,
  ariaLabel,
  category,
  allItem,
  groups,
  activeSlug,
  search,
}: FacetSidebarProps): ReactElement {
  const { locale } = useParams({ from: "/$locale" });
  const active = activeSlug ?? ALL_SLUG;

  /** 渲一个 facet 行（含其可选一层子档，缩进渲在下方）。父自身仍可选中过滤。 */
  const renderItem = (item: FacetSidebarItem, depth: number): ReactElement => {
    const Icon = item.icon;
    const on = active === item.slug;
    return (
      <Fragment key={item.slug}>
        <Link
          to="/$locale/prediction/$category/$facet"
          params={{ locale, category, facet: item.slug }}
          search={search}
          className={rowClass(on, depth)}
          data-testid={`${testIdPrefix}-facet-${item.slug}`}
          aria-current={on ? "page" : undefined}
        >
          <Icon className="size-[15px] shrink-0" />
          <span className="min-w-0 flex-1 truncate text-left">{item.label}</span>
          <span className="text-muted-foreground/80 text-caption font-mono font-semibold tabular-nums">
            {item.count}
          </span>
        </Link>
        {item.children?.map((child) => renderItem(child, depth + 1))}
      </Fragment>
    );
  };

  return (
    <>
      <CompactFacetRail
        testIdPrefix={testIdPrefix}
        ariaLabel={ariaLabel}
        category={category}
        allItem={allItem}
        groups={groups}
        activeSlug={activeSlug}
        search={search}
      />

      <nav
        className="hidden w-[208px] shrink-0 flex-col gap-0.5 self-start md:flex"
        data-testid={`${testIdPrefix}-facet-sidebar`}
        aria-label={ariaLabel}
      >
        {/* All（无 facet 段 → 分类根路由）。 */}
        <Link
          to="/$locale/prediction/$category"
          params={{ locale, category }}
          search={search}
          // exact：否则「All」(=/category) 会 fuzzy-prefix 匹配 /category/<facet> 深链 → 误标 aria-current。
          activeOptions={{ exact: true }}
          className={rowClass(active === ALL_SLUG, 0)}
          data-testid={`${testIdPrefix}-facet-all`}
          aria-current={active === ALL_SLUG ? "page" : undefined}
        >
          <LayoutGrid className="size-[15px] shrink-0" />
          <span className="min-w-0 flex-1 truncate text-left">{allItem.label}</span>
          <span className="text-muted-foreground/80 text-caption font-mono font-semibold tabular-nums">
            {allItem.count}
          </span>
        </Link>

        {groups.map((group, groupIndex) => {
          if (group.items.length === 0) return null;
          return (
            <Fragment key={groupIndex}>
              <hr className="bg-border mx-1 my-[7px] h-px shrink-0 border-0" />
              {group.items.map((item) => renderItem(item, 0))}
            </Fragment>
          );
        })}
      </nav>
    </>
  );
}
