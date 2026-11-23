import type { ReactElement } from "react";
import { Trans } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { ChevronRight, Clock3, Droplets, Flame } from "lucide-react";

import type { PredictionEvent } from "@sigla/prediction";
import {
  categoryKeyForEvent,
  formatChancePercent,
  formatVolume,
  projectPredictionSearchResult,
} from "@sigla/prediction/shell";
import { cn } from "@sigla/uikit/lib/utils";

import { useCategoryLabels } from "../../categoryCopy";
import { PredThumb } from "../../PredThumb";
import {
  formatSearchCommentCount,
  formatSearchEndDate,
  searchSeriesLabel,
} from "./predictionSearchFormat";
import { usePredictionSearchLabels } from "./predictionSearchOptions";

export function PredictionSearchResultRow({
  event,
}: {
  readonly event: PredictionEvent;
}): ReactElement {
  const { locale } = useParams({ from: "/$locale" });
  const categoryLabels = useCategoryLabels();
  const labels = usePredictionSearchLabels();
  const categoryKey = categoryKeyForEvent(event);
  const categoryLabel = categoryKey === null ? null : categoryLabels[categoryKey];
  const fallbackSeries = labels.topic[categoryKey ?? ""] ?? labels.sort.trend;
  const result = projectPredictionSearchResult(event);
  const endDate = formatSearchEndDate(event, locale);
  const volumeLabel = event.metricsAvailable ? formatVolume(event.volume) : "—";

  return (
    <Link
      to="/$locale/prediction/markets/$eventSlug"
      params={{ locale, eventSlug: event.slug }}
      className="group hover:bg-fill-2 rounded-container flex min-w-0 items-center gap-3 px-3 py-3 transition-colors"
      data-testid="prediction-search-result"
    >
      <PredThumb imageUrl={event.imageUrl} />

      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="text-muted-foreground text-caption flex min-w-0 items-center gap-1.5 overflow-hidden leading-4 font-medium">
          {categoryLabel !== null && <span className="shrink-0">{categoryLabel}</span>}
          {categoryLabel !== null && <span aria-hidden="true">·</span>}
          <span className="truncate">{searchSeriesLabel(event, fallbackSeries)}</span>
          {result.marketCount > 1 && (
            <span className="bg-fill text-foreground rounded-control text-caption shrink-0 px-1.5 py-0.5 leading-3 font-bold tracking-wide uppercase">
              <Trans>Event</Trans>
            </span>
          )}
          {event.isNew && !event.isResolved && (
            <span className="bg-fill text-foreground rounded-control text-caption shrink-0 px-1.5 py-0.5 leading-3 font-bold tracking-wide uppercase">
              <Trans context="sort-option">New</Trans>
            </span>
          )}
          {event.isResolved && (
            <span className="bg-success/15 text-success rounded-control text-caption shrink-0 px-1.5 py-0.5 leading-3 font-bold tracking-wide uppercase">
              <Trans>Resolved</Trans>
            </span>
          )}
        </div>

        <div className="text-foreground text-title truncate leading-5 font-semibold tracking-[-0.012em]">
          {event.title}
        </div>

        <div className="text-muted-foreground text-label flex min-w-0 items-center gap-2.5 overflow-hidden leading-4 font-medium whitespace-nowrap">
          <span className="text-foreground/80 shrink-0 font-semibold">
            <Trans>{volumeLabel} Vol.</Trans>
          </span>
          {result.marketCount > 1 && (
            <span className="shrink-0">
              <Trans>{result.marketCount} markets</Trans>
            </span>
          )}
          {event.metricsAvailable && event.volume24hr.gt(0) && (
            <span className="inline-flex shrink-0 items-center gap-1">
              <Flame className="size-3" aria-hidden="true" />
              <Trans>{formatVolume(event.volume24hr)} today</Trans>
            </span>
          )}
          {event.metricsAvailable && event.liquidity.gt(0) && (
            <span className="inline-flex shrink-0 items-center gap-1">
              <Droplets className="size-3" aria-hidden="true" />
              <Trans>{formatVolume(event.liquidity)} Liq.</Trans>
            </span>
          )}
          {event.isResolved ? (
            <span className="shrink-0">
              <Trans>Settled</Trans>
            </span>
          ) : (
            endDate && (
              <span className="inline-flex shrink-0 items-center gap-1">
                <Clock3 className="size-3" aria-hidden="true" />
                <Trans>Ends {endDate}</Trans>
              </span>
            )
          )}
          {event.commentCount > 0 && (
            <span className="shrink-0">
              <Trans>{formatSearchCommentCount(event.commentCount)} comments</Trans>
            </span>
          )}
        </div>
      </div>

      <div className="flex min-w-[72px] shrink-0 flex-col items-end gap-0.5">
        <span
          className={cn(
            "text-foreground text-headline leading-6 font-bold tracking-[-0.035em]",
            event.isResolved && "text-success",
          )}
        >
          {result.leadChance === null ? <Trans>—</Trans> : formatChancePercent(result.leadChance)}
        </span>
        <span className="text-muted-foreground text-label max-w-[140px] truncate leading-4">
          {result.leadLabel ?? <Trans>Market</Trans>}
        </span>
      </div>

      <ChevronRight
        className="text-muted-foreground group-hover:text-foreground size-4 shrink-0 transition-colors"
        aria-hidden="true"
      />
    </Link>
  );
}
