import { useEffect, useRef, useState, type ReactElement } from "react";
import { Trans } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { ChevronDown, LayoutGrid } from "lucide-react";

import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";

import { CompactFacetMenu, FacetCount } from "./CompactFacetMenu";
import { projectCompactFacetNavigation, type FacetSidebarGroup } from "./compactFacetNavigation";

interface CompactFacetRailProps {
  readonly testIdPrefix: string;
  readonly ariaLabel: string;
  readonly category: string;
  readonly allItem: { readonly label: string; readonly count: string };
  readonly groups: readonly FacetSidebarGroup[];
  readonly activeSlug: string | undefined;
  readonly search: { readonly q: string | undefined; readonly type: string | undefined };
}

const ALL_SLUG = "all";

const chipClass = (active: boolean) =>
  cn(
    "flex h-[34px] shrink-0 items-center gap-1.5 rounded-container px-2.5 text-label font-semibold transition-colors",
    active
      ? "bg-fill-2 text-foreground"
      : "text-muted-foreground hover:bg-fill-2 hover:text-foreground",
  );

/** `<768px` 的共享 facet 导航 renderer（ADR-0075 D6）。 */
export function CompactFacetRail({
  testIdPrefix,
  ariaLabel,
  category,
  allItem,
  groups,
  activeSlug,
  search,
}: CompactFacetRailProps): ReactElement {
  const { locale } = useParams({ from: "/$locale" });
  const active = activeSlug ?? ALL_SLUG;
  const activeRef = useRef<HTMLAnchorElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const { railItems, menuGroups } = projectCompactFacetNavigation(groups, activeSlug);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);

  return (
    <nav
      className="w-full min-w-0 md:hidden"
      data-testid={`${testIdPrefix}-facet-rail`}
      aria-label={ariaLabel}
    >
      <div
        className="scrollbar-hide flex max-w-full min-w-0 gap-1.5 overflow-x-auto overscroll-x-contain"
        data-testid={`${testIdPrefix}-facet-rail-scroll`}
      >
        <Link
          ref={active === ALL_SLUG ? activeRef : undefined}
          to="/$locale/prediction/$category"
          params={{ locale, category }}
          search={search}
          activeOptions={{ exact: true }}
          className={chipClass(active === ALL_SLUG)}
          data-testid={`${testIdPrefix}-facet-rail-all`}
          aria-current={active === ALL_SLUG ? "page" : undefined}
        >
          <LayoutGrid className="size-3.5" />
          <span>{allItem.label}</span>
          <FacetCount count={allItem.count} />
        </Link>

        {railItems.map((item) => {
          const Icon = item.icon;
          const isActive = active === item.slug;
          return (
            <Link
              key={item.slug}
              ref={isActive ? activeRef : undefined}
              to="/$locale/prediction/$category/$facet"
              params={{ locale, category, facet: item.slug }}
              search={search}
              className={chipClass(isActive)}
              data-testid={`${testIdPrefix}-facet-rail-${item.slug}`}
              aria-current={isActive ? "page" : undefined}
            >
              <Icon className="size-3.5" />
              <span>{item.label}</span>
              <FacetCount count={item.count} />
            </Link>
          );
        })}

        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="regular"
              className="shrink-0"
              rightIcon={<ChevronDown className="size-3.5" />}
              data-testid={`${testIdPrefix}-facet-more`}
            >
              <Trans>More</Trans>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="w-[240px] max-w-[calc(100vw-24px)]"
            data-testid={`${testIdPrefix}-facet-menu`}
          >
            <CompactFacetMenu
              groups={menuGroups}
              locale={locale}
              category={category}
              search={search}
              activeSlug={activeSlug}
              testIdPrefix={testIdPrefix}
              onNavigate={() => setMenuOpen(false)}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </nav>
  );
}
