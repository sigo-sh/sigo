import type { ReactElement } from "react";
import { Search } from "lucide-react";

import type { PredictionSearchSort, PredictionSearchStatus } from "@sigla/prediction";
import { isPredictionSearchSort, isPredictionSearchStatus } from "@sigla/prediction/shell";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Input } from "@sigla/uikit/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@sigla/uikit/ui/toggle-group";

import {
  PREDICTION_SEARCH_SORT_OPTIONS,
  usePredictionSearchLabels,
} from "./predictionSearchOptions";

const FILTER_TOGGLE_CLASS_NAME =
  "rounded-container border-input bg-fill-2 px-2.5 text-label font-semibold text-muted-foreground hover:bg-fill hover:text-foreground data-[state=on]:bg-fill data-[state=on]:font-bold data-[state=on]:text-foreground";

export function PredictionSearchFilterRail({
  eventQuery,
  onEventQueryChange,
  sort,
  onSortChange,
  status,
  onStatusChange,
  onClear,
}: {
  readonly eventQuery: string;
  readonly onEventQueryChange: (value: string) => void;
  readonly sort: PredictionSearchSort;
  readonly onSortChange: (value: PredictionSearchSort) => void;
  readonly status: PredictionSearchStatus;
  readonly onStatusChange: (value: PredictionSearchStatus) => void;
  readonly onClear: () => void;
}): ReactElement {
  const labels = usePredictionSearchLabels();

  return (
    <aside className="flex w-full shrink-0 flex-col gap-3 lg:sticky lg:top-3 lg:w-[300px] lg:self-start">
      <div className="bg-fill-2 rounded-surface flex flex-col gap-4 p-3.5">
        <Input
          type="search"
          variant="inside"
          value={eventQuery}
          onChange={(event) => onEventQueryChange(event.target.value)}
          leftIcon={<Search className="size-4" />}
          placeholder={labels.searchEvents}
          aria-label={labels.searchEvents}
          data-testid="prediction-search-events"
          className="rounded-container text-body h-[38px] gap-2 px-3"
        />

        <div className="flex flex-col gap-2">
          <span className="text-foreground text-label font-semibold">{labels.sortBy}</span>
          <ToggleGroup
            type="single"
            value={sort}
            onValueChange={(value) => {
              if (isPredictionSearchSort(value)) onSortChange(value);
            }}
            className="w-full flex-wrap justify-start gap-1.5"
            spacing={7}
            aria-label={labels.sortBy}
          >
            {PREDICTION_SEARCH_SORT_OPTIONS.map(({ key, icon: Icon }) => (
              <ToggleGroupItem
                key={key}
                value={key}
                variant="outline"
                size="sm"
                aria-label={labels.sort[key]}
                className={cn("gap-1.5", FILTER_TOGGLE_CLASS_NAME)}
              >
                <Icon
                  className={cn(
                    "size-3.5",
                    sort === key ? "text-primary" : "text-muted-foreground",
                  )}
                  aria-hidden="true"
                />
                {labels.sort[key]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-foreground text-label font-semibold">{labels.eventStatus}</span>
          <ToggleGroup
            type="single"
            value={status}
            onValueChange={(value) => {
              if (isPredictionSearchStatus(value)) onStatusChange(value);
            }}
            className="w-full justify-start gap-1.5"
            spacing={7}
            aria-label={labels.eventStatus}
          >
            {(["active", "resolved", "all"] as const).map((key) => (
              <ToggleGroupItem
                key={key}
                value={key}
                variant="outline"
                size="sm"
                aria-label={labels.status[key]}
                data-testid={`prediction-search-status-${key}`}
                className={FILTER_TOGGLE_CLASS_NAME}
              >
                {labels.status[key]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      </div>

      <Button
        type="button"
        variant="ghost"
        size="small"
        onClick={onClear}
        className="text-muted-foreground text-label w-fit px-1"
        data-testid="prediction-search-clear"
      >
        {labels.clearFilters}
      </Button>
    </aside>
  );
}
