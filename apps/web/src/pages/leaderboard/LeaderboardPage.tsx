import { useState } from "react";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { AlertTriangle, Search } from "lucide-react";

import {
  useLeaderboard,
  useLeaderboardOrdering,
  useLeaderboardWindow,
  type LeaderboardWindowLabel,
} from "@sigla/leaderboard";
import {
  DEFAULT_LEADERBOARD_PAGE_SIZE,
  getLeaderboardWindowLabel,
  LEADERBOARD_WINDOW_OPTIONS,
  parseLeaderboardWindow,
  projectLeaderboardPagination,
  projectLeaderboardSearch,
  projectLeaderboardWindow,
} from "@sigla/leaderboard/shell";
import { EmptyState, FilterBar, FilterBarItem } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Input } from "@sigla/uikit/ui/input";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { IndexTemplate } from "@/layout/templates/IndexTemplate";
import { useOpenTrader, useTraderHref } from "@/platform/routing/useOpenTrader";

import { LeaderboardPagination } from "./LeaderboardPagination";
import { LeaderboardTable } from "./LeaderboardTable";

const LEADERBOARD_WINDOW_MESSAGES: Readonly<Record<LeaderboardWindowLabel, MessageDescriptor>> = {
  "24h": msg({ message: "24h", context: "leaderboard-window" }),
  "7D": msg({ message: "7D", context: "leaderboard-window" }),
  "30D": msg({ message: "30D", context: "leaderboard-window" }),
  "All-time": msg({ message: "All-time", context: "leaderboard-window" }),
};
export function LeaderboardPage() {
  const { i18n, t } = useLingui();
  const leaderboard = useLeaderboard();
  const openTrader = useOpenTrader();
  const traderHref = useTraderHref();
  const [query, setQuery] = useState("");
  const [pagination, setPagination] = useState({
    pageIndex: 0,
    pageSize: DEFAULT_LEADERBOARD_PAGE_SIZE,
    sourceUpdatedAt: leaderboard.dataUpdatedAt,
  });
  const [ordering, selectSortKey] = useLeaderboardOrdering();
  const [window, setWindow] = useLeaderboardWindow();
  const searchResults = projectLeaderboardSearch(leaderboard.data ?? [], query, window, ordering);
  const page = projectLeaderboardPagination(
    searchResults,
    pagination.pageIndex,
    pagination.pageSize,
  );

  if (pagination.sourceUpdatedAt !== leaderboard.dataUpdatedAt) {
    setPagination({
      pageIndex: page.pageIndex,
      pageSize: pagination.pageSize,
      sourceUpdatedAt: leaderboard.dataUpdatedAt,
    });
  }
  const windowedRows = projectLeaderboardWindow(page.items, window);
  const windowLabel = getLeaderboardWindowLabel(window);
  const localizedWindowLabel = i18n._(LEADERBOARD_WINDOW_MESSAGES[windowLabel]);
  const searchPlaceholder = t`Search by wallet address...`;
  const windowSelectorLabel = t`Leaderboard time window`;

  return (
    <IndexTemplate
      data-testid="leaderboard-page"
      title={<Trans>Leaderboard</Trans>}
      actions={
        <Input
          type="search"
          className="w-40 sm:w-[280px]"
          variant="inside"
          size="md"
          leftIcon={<Search aria-hidden="true" className="size-4" />}
          aria-label={searchPlaceholder}
          placeholder={searchPlaceholder}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setPagination((current) => ({ ...current, pageIndex: 0 }));
          }}
        />
      }
      toolbar={
        <FilterBar
          aria-label={windowSelectorLabel}
          value={window}
          onValueChange={(value) => {
            setWindow(parseLeaderboardWindow(value));
            setPagination((current) => ({ ...current, pageIndex: 0 }));
          }}
        >
          {LEADERBOARD_WINDOW_OPTIONS.map((option) => (
            <FilterBarItem key={option.value} value={option.value}>
              {i18n._(LEADERBOARD_WINDOW_MESSAGES[option.label])}
            </FilterBarItem>
          ))}
        </FilterBar>
      }
    >
      {leaderboard.isPending && (
        <div role="status" aria-labelledby="leaderboard-loading-label" className="space-y-2">
          <Skeleton className="h-[46px] w-full" />
          {Array.from({ length: 10 }, (_, index) => (
            <Skeleton key={index} className="h-12 w-full" />
          ))}
          <span id="leaderboard-loading-label" className="sr-only">
            <Trans>Loading leaderboard</Trans>
          </span>
        </div>
      )}

      {leaderboard.isError && (
        <EmptyState
          role="alert"
          icon={<AlertTriangle />}
          action={
            <Button
              type="button"
              variant="secondary"
              size="small"
              onClick={() => void leaderboard.refetch()}
            >
              <Trans>Retry</Trans>
            </Button>
          }
        >
          <Trans>Leaderboard data unavailable. Check your connection and try again.</Trans>
        </EmptyState>
      )}

      {leaderboard.data && (
        <>
          <LeaderboardTable
            rows={windowedRows}
            ordering={ordering}
            onSort={(sortKey) => {
              selectSortKey(sortKey);
              setPagination((current) => ({ ...current, pageIndex: 0 }));
            }}
            windowLabel={localizedWindowLabel}
            traderHref={traderHref}
            onOpenTrader={(address) => openTrader({ address })}
          />
          <LeaderboardPagination
            page={page}
            onPageSizeChange={(pageSize) =>
              setPagination({
                pageIndex: 0,
                pageSize,
                sourceUpdatedAt: leaderboard.dataUpdatedAt,
              })
            }
            onPrevious={() =>
              setPagination((current) => ({
                ...current,
                pageIndex: Math.max(0, page.pageIndex - 1),
              }))
            }
            onNext={() =>
              setPagination((current) => ({
                ...current,
                pageIndex: Math.min(page.pageCount - 1, page.pageIndex + 1),
              }))
            }
          />
        </>
      )}

      <p data-testid="leaderboard-footnote" className="text-muted-foreground text-body-lg">
        <Trans>
          Excludes accounts with less than 100k USDC account value and less than 10M USDC trading
          volume. ROI = PNL / max(100, starting account value + maximum net deposits) for the time
          window.
        </Trans>
      </p>
    </IndexTemplate>
  );
}
