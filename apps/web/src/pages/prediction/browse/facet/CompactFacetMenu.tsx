import { Fragment, type ReactElement } from "react";
import { Link } from "@tanstack/react-router";

import { cn } from "@sigla/uikit";
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@sigla/uikit/ui/dropdown-menu";

import type { CompactFacetMenuItem } from "./compactFacetNavigation";

interface CompactFacetMenuProps {
  readonly groups: readonly { readonly items: readonly CompactFacetMenuItem[] }[];
  readonly locale: string;
  readonly category: string;
  readonly search: { readonly q: string | undefined; readonly type: string | undefined };
  readonly activeSlug: string | undefined;
  readonly testIdPrefix: string;
  readonly onNavigate: () => void;
}

export function FacetCount({ count }: { readonly count: string }): ReactElement {
  return (
    <span className="text-muted-foreground/80 text-caption font-mono font-semibold tabular-nums">
      {count}
    </span>
  );
}

/** More 菜单的一档；子项沿用桌面的一层树，不把层级拍平。 */
function MenuItem({
  node,
  locale,
  category,
  search,
  activeSlug,
  testIdPrefix,
  onNavigate,
  indented = false,
}: Omit<CompactFacetMenuProps, "groups"> & {
  readonly node: CompactFacetMenuItem;
  readonly indented?: boolean;
}): ReactElement {
  const Icon = node.item.icon;
  const content = (
    <>
      <Icon className="size-4" />
      <span className="min-w-0 flex-1 truncate">{node.item.label}</span>
      <FacetCount count={node.item.count} />
    </>
  );

  return (
    <>
      {node.selectable ? (
        <DropdownMenuItem
          asChild
          selected={activeSlug === node.item.slug}
          className={cn(indented && "pl-8")}
        >
          <Link
            to="/$locale/prediction/$category/$facet"
            params={{ locale, category, facet: node.item.slug }}
            search={search}
            onClick={onNavigate}
            data-testid={`${testIdPrefix}-facet-menu-${node.item.slug}`}
            aria-current={activeSlug === node.item.slug ? "page" : undefined}
          >
            {content}
          </Link>
        </DropdownMenuItem>
      ) : (
        <DropdownMenuLabel
          className={cn("flex items-center gap-1.5 font-semibold", indented && "pl-8")}
        >
          {content}
        </DropdownMenuLabel>
      )}

      {node.children.map((child) => (
        <MenuItem
          key={child.item.slug}
          node={child}
          locale={locale}
          category={category}
          search={search}
          activeSlug={activeSlug}
          testIdPrefix={testIdPrefix}
          onNavigate={onNavigate}
          indented
        />
      ))}
    </>
  );
}

export function CompactFacetMenu({
  groups,
  locale,
  category,
  search,
  activeSlug,
  testIdPrefix,
  onNavigate,
}: CompactFacetMenuProps): ReactElement {
  return (
    <>
      {groups.map((group, groupIndex) => (
        <Fragment key={group.items[0]?.item.slug ?? groupIndex}>
          {groupIndex > 0 && <DropdownMenuSeparator />}
          <DropdownMenuGroup>
            {group.items.map((node) => (
              <MenuItem
                key={node.item.slug}
                node={node}
                locale={locale}
                category={category}
                search={search}
                activeSlug={activeSlug}
                testIdPrefix={testIdPrefix}
                onNavigate={onNavigate}
              />
            ))}
          </DropdownMenuGroup>
        </Fragment>
      ))}
    </>
  );
}
