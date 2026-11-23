import type { LucideIcon } from "lucide-react";

/** 一档 facet 的展示数据；桌面侧栏与窄屏 rail 共用同一份输入。 */
export interface FacetSidebarItem {
  readonly slug: string;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly count: string;
  readonly children?: readonly FacetSidebarItem[];
}

/** 一个视觉分组（组间以分隔线隔开；空组不渲）。 */
export interface FacetSidebarGroup {
  readonly items: readonly FacetSidebarItem[];
}

export interface CompactFacetMenuItem {
  readonly item: FacetSidebarItem;
  /** rail 已展示父项时，菜单只保留它作为子层标题，不再生成重复链接。 */
  readonly selectable: boolean;
  readonly children: readonly CompactFacetMenuItem[];
}

export interface CompactFacetNavigation {
  readonly railItems: readonly FacetSidebarItem[];
  readonly menuGroups: readonly { readonly items: readonly CompactFacetMenuItem[] }[];
}

const COMPACT_PRIMARY_COUNT = 4;

function findItem(
  groups: readonly FacetSidebarGroup[],
  activeSlug: string | undefined,
): FacetSidebarItem | undefined {
  if (activeSlug === undefined) return undefined;

  for (const group of groups) {
    for (const item of group.items) {
      if (item.slug === activeSlug) return item;
      const child = item.children?.find(({ slug }) => slug === activeSlug);
      if (child) return child;
    }
  }
  return undefined;
}

function projectMenuItem(
  item: FacetSidebarItem,
  railSlugs: ReadonlySet<string>,
): CompactFacetMenuItem | null {
  const children = (item.children ?? []).flatMap((child) => {
    const projected = projectMenuItem(child, railSlugs);
    return projected ? [projected] : [];
  });
  const selectable = !railSlugs.has(item.slug);

  if (!selectable && children.length === 0) return null;
  return { item, selectable, children };
}

/**
 * 把桌面侧栏的 curated 树投影成窄屏首排与 More 菜单；不复制分类学，也不引入选择状态。
 */
export function projectCompactFacetNavigation(
  groups: readonly FacetSidebarGroup[],
  activeSlug: string | undefined,
): CompactFacetNavigation {
  const primaryItems = groups.flatMap(({ items }) => items).slice(0, COMPACT_PRIMARY_COUNT);
  const activeItem = findItem(groups, activeSlug);
  const railItems =
    activeItem && !primaryItems.some(({ slug }) => slug === activeItem.slug)
      ? [...primaryItems, activeItem]
      : primaryItems;
  const railSlugs = new Set(railItems.map(({ slug }) => slug));
  const menuGroups = groups.flatMap((group) => {
    const items = group.items.flatMap((item) => {
      const projected = projectMenuItem(item, railSlugs);
      return projected ? [projected] : [];
    });
    return items.length > 0 ? [{ items }] : [];
  });

  return { railItems, menuGroups };
}
