import { useEffect, useRef, useState, type ReactElement } from "react";
import { Trans } from "@lingui/react/macro";
import { useMatchRoute, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useDebounce } from "ahooks";
import { Search, X } from "lucide-react";

import { usePredictionSearch } from "@sigla/prediction";
import { formatChancePercent, projectPredictionSearchResult } from "@sigla/prediction/shell";
import { Button } from "@sigla/uikit/ui/button";
import { Input } from "@sigla/uikit/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "@sigla/uikit/ui/popover";

import {
  normalizePredictionSearchSort,
  normalizePredictionSearchStatus,
} from "./browse/predictionSearch";
import {
  PREDICTION_SEARCH_SORT_OPTIONS,
  PREDICTION_SEARCH_TOPIC_OPTIONS,
  usePredictionSearchLabels,
} from "./browse/search/predictionSearchOptions";
import { PredThumb } from "./PredThumb";

export function PredictionSearchBox(): ReactElement {
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const matchRoute = useMatchRoute();
  const inputRef = useRef<HTMLInputElement>(null);
  const labels = usePredictionSearchLabels();
  const { q, sort, status } = useSearch({ strict: false });
  const query = typeof q === "string" ? q : "";
  const [inputValue, setInputValue] = useState(query);
  const debouncedInputValue = useDebounce(inputValue, { wait: 240 });
  const currentSort = normalizePredictionSearchSort(sort);
  const currentStatus = normalizePredictionSearchStatus(status);
  const [open, setOpen] = useState(false);
  const isOnSearchableFace = matchRoute({ to: "/$locale/prediction", fuzzy: false }) !== false;
  const previewQuery = debouncedInputValue.trim();
  const { data, isLoading } = usePredictionSearch({
    query: previewQuery,
    sort: currentSort,
    status: currentStatus,
    enabled: open && previewQuery !== "",
  });

  const clearQuery = () => {
    void navigate({
      to: "/$locale/prediction",
      params: { locale },
      search: {
        q: undefined,
        category: undefined,
        sort: currentSort === "trend" ? undefined : currentSort,
        status: currentStatus === "active" ? undefined : currentStatus,
      },
      replace: isOnSearchableFace,
    });
    setInputValue("");
    setOpen(false);
  };

  useEffect(() => {
    // 浏览器前进/后退或外部链接会改变 URL 搜索词，需要把输入框同步回路由状态。
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sync external router state into the input
    setInputValue(query);
  }, [query]);

  useEffect(() => {
    // 输入期间只更新本地值；等用户停顿后再同步 URL 和 BFF，避免每个字符触发一次路由和请求。
    if (inputValue !== debouncedInputValue || inputValue.trim() === query.trim()) return;
    const nextQuery = debouncedInputValue.trim();
    const nextSort = isOnSearchableFace ? currentSort : "trend";
    const nextStatus = isOnSearchableFace ? currentStatus : "active";

    void navigate({
      to: "/$locale/prediction",
      params: { locale },
      search: {
        q: nextQuery === "" ? undefined : nextQuery,
        category: undefined,
        sort: nextSort === "trend" ? undefined : nextSort,
        status: nextStatus === "active" ? undefined : nextStatus,
      },
      replace: isOnSearchableFace,
    });
  }, [
    currentSort,
    currentStatus,
    debouncedInputValue,
    inputValue,
    isOnSearchableFace,
    locale,
    navigate,
    query,
  ]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      setOpen(true);
      inputRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const navigateToSearch = ({
    nextQuery,
    nextSort = currentSort,
    nextStatus = currentStatus,
  }: {
    readonly nextQuery?: string;
    readonly nextSort?: typeof currentSort;
    readonly nextStatus?: typeof currentStatus;
  }) => {
    void navigate({
      to: "/$locale/prediction",
      params: { locale },
      search: {
        q: nextQuery?.trim() === "" ? undefined : nextQuery,
        category: undefined,
        sort: nextSort === "trend" ? undefined : nextSort,
        status: nextStatus === "active" ? undefined : nextStatus,
      },
      replace: isOnSearchableFace,
    });
  };

  const onInputChange = (value: string) => {
    setInputValue(value);
    setOpen(true);
  };

  const onSortChange = (nextSort: typeof currentSort) => {
    navigateToSearch({ nextQuery: query, nextSort, nextStatus: currentStatus });
    setOpen(false);
  };

  const onTopicClick = (
    category: (typeof PREDICTION_SEARCH_TOPIC_OPTIONS)[number]["category"],
    type?: string,
  ) => {
    void navigate({
      to: "/$locale/prediction/$category",
      params: { locale, category },
      search: {
        q: undefined,
        type,
        sort: undefined,
        status: undefined,
      },
    });
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div className="w-full sm:w-60">
          <Input
            ref={inputRef}
            type="text"
            role="searchbox"
            variant="inside"
            value={inputValue}
            onFocus={() => setOpen(true)}
            onChange={(event) => onInputChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setOpen(false);
            }}
            leftIcon={<Search className="size-[15px]" />}
            suffix={
              inputValue === "" ? (
                <kbd className="bg-fill text-muted-foreground rounded-control text-caption px-1.5 py-0.5 font-mono font-bold">
                  /
                </kbd>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="small"
                  iconOnly
                  aria-label={labels.searchPredictions}
                  data-testid="prediction-search-clear-input"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={clearQuery}
                  className="text-muted-foreground hover:text-muted-foreground hover:bg-transparent"
                >
                  <X className="size-3.5" />
                </Button>
              )
            }
            placeholder={labels.searchPredictions}
            aria-label={labels.searchPredictions}
            data-testid="prediction-search"
            className="rounded-container text-body h-[38px] w-full gap-2 px-[13px]"
          />
        </div>
      </PopoverAnchor>

      <PopoverContent
        align="start"
        sideOffset={8}
        variant="bare"
        className="w-[min(520px,calc(100vw-32px))]"
        onOpenAutoFocus={(event) => {
          // Popover 打开时默认会把焦点移到内容区，输入框因此只能打开浮层却无法继续输入。
          event.preventDefault();
          inputRef.current?.focus();
        }}
        data-testid="prediction-search-overlay"
      >
        {inputValue.trim() === "" ? (
          <div className="flex flex-col gap-3 p-4">
            <span className="text-muted-foreground text-caption font-bold tracking-[0.09em] uppercase">
              {labels.browse}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {PREDICTION_SEARCH_SORT_OPTIONS.map(({ key, icon: Icon }) => (
                <Button
                  key={key}
                  type="button"
                  variant="secondary"
                  size="small"
                  onClick={() => onSortChange(key)}
                  leftIcon={<Icon className="size-3.5" />}
                  className="rounded-container gap-1.5 px-2.5"
                >
                  {labels.sort[key]}
                </Button>
              ))}
            </div>

            <span className="text-muted-foreground text-caption mt-1 font-bold tracking-[0.09em] uppercase">
              {labels.topics}
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {PREDICTION_SEARCH_TOPIC_OPTIONS.map(({ key, category, type, icon: Icon, hint }) => (
                <Button
                  key={key}
                  type="button"
                  variant="secondary"
                  size="large"
                  onClick={() => onTopicClick(category, type)}
                  leftIcon={<Icon className="size-4" />}
                  className="rounded-container h-12 justify-start gap-2.5 px-3 text-left"
                >
                  <span className="min-w-0 flex-1 truncate">{labels.topic[key]}</span>
                  {hint && (
                    <span className="bg-fill text-muted-foreground rounded-control text-caption px-1.5 py-0.5 font-bold uppercase">
                      {hint}
                    </span>
                  )}
                </Button>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex max-h-[390px] flex-col overflow-hidden p-2">
            <div className="text-muted-foreground text-label flex items-center gap-2 px-2 py-2 font-semibold">
              <span>{labels.sort.trend}</span>
              {isLoading && <span className="animate-pulse">·</span>}
            </div>
            <div className="overflow-y-auto">
              {(data?.events ?? []).slice(0, 6).map((event) => {
                const result = projectPredictionSearchResult(event);
                return (
                  <Button
                    key={event.id}
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      void navigate({
                        to: "/$locale/prediction/markets/$eventSlug",
                        params: { locale, eventSlug: event.slug },
                      });
                      setOpen(false);
                    }}
                    className="rounded-container h-auto w-full justify-start gap-2.5 px-2 py-2 text-left"
                    data-testid="prediction-search-preview"
                  >
                    <PredThumb imageUrl={event.imageUrl} />
                    <span className="text-body min-w-0 flex-1 truncate font-semibold">
                      {event.title}
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-0.5">
                      <span className="text-body leading-4 font-bold">
                        {result.leadChance === null ? (
                          <Trans>—</Trans>
                        ) : (
                          formatChancePercent(result.leadChance)
                        )}
                      </span>
                      <span className="text-muted-foreground text-caption max-w-[120px] truncate font-medium">
                        {result.leadLabel ?? <Trans>Market</Trans>}
                      </span>
                    </span>
                  </Button>
                );
              })}
              {!isLoading && (data?.events ?? []).length === 0 && (
                <div className="text-muted-foreground text-body-lg px-2 py-6 text-center">
                  <Trans>No markets match “{inputValue.trim()}”</Trans>
                </div>
              )}
            </div>
            {(data?.events ?? []).length > 0 && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => setOpen(false)}
                className="text-primary rounded-container text-label mt-1 w-full justify-start px-2"
              >
                {labels.seeAllResults}
              </Button>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
