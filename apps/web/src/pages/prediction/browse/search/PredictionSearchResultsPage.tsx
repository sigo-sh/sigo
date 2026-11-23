import { useState, type ReactElement } from "react";
import { Plural, Trans } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";

import {
  usePredictionSearch,
  type PredictionSearchSort,
  type PredictionSearchStatus,
} from "@sigla/prediction";
import { Button } from "@sigla/uikit/ui/button";
import { LogoLoading } from "@sigla/uikit/ui/logo-loading";

import { optionalPredictionSearchSort, optionalPredictionSearchStatus } from "../predictionSearch";
import { PredictionSearchFilterRail } from "./PredictionSearchFilterRail";
import { usePredictionSearchLabels } from "./predictionSearchOptions";
import { PredictionSearchResultRow } from "./PredictionSearchResultRow";

export function PredictionSearchResultsPage({
  query,
  sort,
  status,
}: {
  readonly query: string | undefined;
  readonly sort: PredictionSearchSort;
  readonly status: PredictionSearchStatus;
}): ReactElement {
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const labels = usePredictionSearchLabels();
  const [eventQuery, setEventQuery] = useState("");
  const searchOptions = query === undefined ? { sort, status } : { query, sort, status };
  const { data, isLoading, isError, refetch } = usePredictionSearch(searchOptions);
  const normalizedEventQuery = eventQuery.trim().toLowerCase();
  const visibleEvents = (data?.events ?? []).filter((event) => {
    if (normalizedEventQuery === "") return true;
    return event.title.toLowerCase().includes(normalizedEventQuery);
  });

  const updateSearch = (next: {
    readonly sort?: PredictionSearchSort;
    readonly status?: PredictionSearchStatus;
  }) => {
    const nextSort = next.sort ?? sort;
    const nextStatus = next.status ?? status;
    void navigate({
      to: "/$locale/prediction",
      params: { locale },
      search: {
        q: query,
        category: undefined,
        sort: optionalPredictionSearchSort(nextSort),
        status: optionalPredictionSearchStatus(nextStatus),
      },
      replace: true,
    });
  };

  const clearFilters = () => {
    setEventQuery("");
    void navigate({
      to: "/$locale/prediction",
      params: { locale },
      search: {
        q: query,
        category: undefined,
        sort: undefined,
        status: undefined,
      },
      replace: true,
    });
  };

  return (
    <div
      className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_300px]"
      data-testid="prediction-search-results"
    >
      <section className="flex min-w-0 flex-col gap-1">
        <div className="flex items-center gap-3 px-3 pb-2">
          <h2
            className="text-foreground text-headline min-w-0 flex-1 truncate leading-6 font-bold tracking-[-0.025em]"
            data-testid="prediction-search-result-count"
          >
            {query ? (
              <Trans>
                <Plural value={visibleEvents.length} one="# result" other="# results" /> for “
                {query}”
              </Trans>
            ) : (
              <Trans>
                Explore popular predictions ·{" "}
                <Plural value={visibleEvents.length} one="# market" other="# markets" />
              </Trans>
            )}
          </h2>
        </div>

        {isLoading ? (
          <div className="flex min-h-[32vh] items-center justify-center">
            <LogoLoading />
          </div>
        ) : isError ? (
          <div className="text-muted-foreground text-body-lg flex min-h-[32vh] flex-col items-center justify-center gap-3 text-center">
            <Trans>Couldn’t load prediction markets. Please try again.</Trans>
            <Button type="button" variant="secondary" size="small" onClick={() => void refetch()}>
              <Trans>Try again</Trans>
            </Button>
          </div>
        ) : visibleEvents.length === 0 ? (
          <div
            className="text-muted-foreground text-body-lg flex min-h-[32vh] items-center justify-center text-center"
            data-testid="prediction-search-empty"
          >
            {normalizedEventQuery === "" ? labels.noSearchResults : labels.noMarketsMatch}
          </div>
        ) : (
          <div className="divide-border divide-y">
            {visibleEvents.map((event) => (
              <PredictionSearchResultRow key={event.id} event={event} />
            ))}
          </div>
        )}
      </section>

      <PredictionSearchFilterRail
        eventQuery={eventQuery}
        onEventQueryChange={setEventQuery}
        sort={sort}
        onSortChange={(nextSort) => updateSearch({ sort: nextSort })}
        status={status}
        onStatusChange={(nextStatus) => updateSearch({ status: nextStatus })}
        onClear={clearFilters}
      />
    </div>
  );
}
