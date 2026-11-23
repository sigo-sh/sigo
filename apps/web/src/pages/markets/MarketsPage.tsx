import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Search, Star } from "lucide-react";

import {
  DEFAULT_MARKET_SELECTOR_PREFERENCES,
  selectMarkets,
  type MarketSelectorSortPreset,
} from "@sigla/market-selector";
import { useOutcomeCards } from "@sigla/outcome";
import { usePerpSelectorEntries } from "@sigla/perps";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useSpotMarketCapDisplay,
  useSpotSelectorEntries,
  useSpotTokenSymbolByIndex,
} from "@sigla/spot";
import { EmptyState, FilterBar, FilterBarItem } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Input } from "@sigla/uikit/ui/input";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { IndexTemplate } from "@/layout/templates/IndexTemplate";

import { MarketsFundingView } from "./MarketsFundingView";
import { isFundingViewAvailable, pickMovers, resolveMarketsView, tabCounts } from "./marketsModel";
import { MarketsMovers } from "./MarketsMovers";
import { MarketsOutcomes } from "./MarketsOutcomes";
import { MarketsOverviewTable } from "./MarketsOverviewTable";
import { projectMarketsRow, type MarketsRow } from "./marketsRows";
import {
  DEFAULT_MARKETS_TAB,
  DEFAULT_MARKETS_VIEW,
  isMarketsTab,
  isMarketsView,
  MARKETS_TABS,
  type MarketsTab,
  type MarketsView,
} from "./marketsSearch";
import { useMarketSparklines } from "./useMarketSparklines";

/** 概览表一次渲染的行数；HL universe 有几百个，走势线按可见行取数（见 useMarketSparklines）。 */
const PAGE_SIZE = 25;

export function MarketsPage() {
  const { t } = useLingui();
  const search = useSearch({ from: "/$locale/markets" });
  const navigate = useNavigate({ from: "/$locale/markets" });
  const tab = search.tab ?? DEFAULT_MARKETS_TAB;
  const view = resolveMarketsView(tab, search.view ?? DEFAULT_MARKETS_VIEW);
  const [query, setQuery] = useState("");
  const [sortPreset, setSortPreset] = useState<MarketSelectorSortPreset>(
    DEFAULT_MARKET_SELECTOR_PREFERENCES.sortPreset,
  );
  // 「加载更多」只对当前 分类 × 视图 × 搜索词 有效，换了就回第一页（渲染期校正，不用 effect）。
  const scope = `${tab}|${view}|${query}`;
  const [shown, setShown] = useState({ scope, count: PAGE_SIZE });
  const visibleCount = shown.scope === scope ? shown.count : PAGE_SIZE;

  const perp = usePerpSelectorEntries(ACTIVE_MARKET_DATA_DEMAND, {
    tokenSymbolByIndex: useSpotTokenSymbolByIndex(ACTIVE_MARKET_DATA_DEMAND),
  });
  const spot = useSpotSelectorEntries(ACTIVE_MARKET_DATA_DEMAND);
  // 市值列不在本页，不触发覆盖表的懒取。
  const marketCap = useSpotMarketCapDisplay(false);
  const outcomes = useOutcomeCards(ACTIVE_MARKET_DATA_DEMAND);

  const rows: ReadonlyArray<MarketsRow> = [...perp.entries, ...spot.entries].map((entry) =>
    projectMarketsRow(entry, marketCap),
  );
  const outcomeCards = outcomes.cards;

  const selection = selectMarkets(rows, {
    preferences: { ...DEFAULT_MARKET_SELECTOR_PREFERENCES, mainTab: tab, sortPreset },
    searchQuery: query,
  });
  const counts = tabCounts(rows, outcomeCards.length);
  const movers = pickMovers(rows);
  const visibleRows = selection.rows.slice(0, visibleCount);
  const sparklines = useMarketSparklines([
    ...new Set([
      ...movers.map(({ row }) => row.markets.sparkCoin),
      ...(tab === "outcome" || view === "funding"
        ? []
        : visibleRows.map((row) => row.markets.sparkCoin)),
    ]),
  ]);

  const tabLabels: Readonly<Record<MarketsTab, string>> = {
    favorites: t`Favorites`,
    all: t`All`,
    crypto: t`Crypto`,
    tradfi: t`TradFi`,
    spot: t`Spot`,
    outcome: t({ message: "Outcomes", context: "market-kind" }),
  };
  const isLoading = perp.isLoading || spot.isLoading;

  const setTab = (next: MarketsTab) =>
    void navigate({ search: (prev) => ({ ...prev, tab: next }), replace: true });
  const setView = (next: MarketsView) =>
    void navigate({ search: (prev) => ({ ...prev, view: next }), replace: true });

  return (
    <IndexTemplate
      data-testid="markets-page"
      title={<Trans>Markets</Trans>}
      actions={
        <Input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t`Search markets`}
          aria-label={t`Search markets`}
          variant="inside"
          size="md"
          leftIcon={<Search className="size-4" />}
          className="w-40 sm:w-[280px]"
        />
      }
      toolbar={
        <FilterBar
          aria-label={t`Market category`}
          value={tab}
          onValueChange={(value) => {
            if (isMarketsTab(value)) setTab(value);
          }}
          end={
            <FilterBar
              aria-label={t({ message: "Columns", context: "view-mode" })}
              value={view}
              onValueChange={(value) => {
                if (isMarketsView(value)) setView(value);
              }}
            >
              <FilterBarItem value="overview">
                <Trans>Overview</Trans>
              </FilterBarItem>
              <FilterBarItem
                value="funding"
                disabled={!isFundingViewAvailable(tab)}
                title={
                  isFundingViewAvailable(tab) ? undefined : t`Spot and outcomes have no funding`
                }
              >
                <Trans>Funding</Trans>
              </FilterBarItem>
            </FilterBar>
          }
        >
          {MARKETS_TABS.map((value) => (
            <FilterBarItem key={value} value={value} data-testid={`markets-tab-${value}`}>
              {tabLabels[value]}
              <span className="text-text-3 ml-1.5">{counts[value]}</span>
            </FilterBarItem>
          ))}
        </FilterBar>
      }
    >
      <MarketsMovers movers={movers} sparklines={sparklines} />

      <div className="overflow-x-auto">
        {tab === "outcome" ? (
          <MarketsOutcomes
            cards={outcomeCards}
            query={query}
            isLoading={outcomes.isLoading}
            isError={outcomes.isError}
            onRetry={() => void outcomes.refetch()}
          />
        ) : view === "funding" ? (
          <MarketsFundingView
            coins={
              new Set(
                selection.rows.flatMap((row) =>
                  row.display.asset.kind === "perp" ? [row.display.asset.coin] : [],
                ),
              )
            }
          />
        ) : isLoading ? (
          <div aria-hidden="true" className="flex flex-col gap-1">
            {Array.from({ length: 9 }, (_, index) => (
              <Skeleton key={index} className="rounded-container h-12 w-full" />
            ))}
          </div>
        ) : selection.rows.length === 0 ? (
          <EmptyState
            role="status"
            icon={tab === "favorites" ? <Star /> : <Search />}
            className="py-16"
          >
            {query.trim() !== "" ? (
              <Trans>No markets match your search</Trans>
            ) : tab === "favorites" ? (
              <Trans>Star a market to pin it here</Trans>
            ) : (
              <Trans>No markets</Trans>
            )}
          </EmptyState>
        ) : (
          <>
            <MarketsOverviewTable
              rows={visibleRows}
              sparklines={sparklines}
              sortPreset={selection.sortPreset}
              sortPresets={selection.sortPresets}
              onSortPreset={setSortPreset}
            />
            {selection.rows.length > visibleCount ? (
              <div className="flex justify-center pt-3">
                <Button
                  type="button"
                  variant="ghost"
                  size="small"
                  data-testid="markets-show-more"
                  onClick={() => setShown({ scope, count: visibleCount + PAGE_SIZE })}
                >
                  <Trans>Show more</Trans>
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </IndexTemplate>
  );
}
