import { useState, type ReactElement } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { AlertTriangle, Search } from "lucide-react";

import type {
  OutcomeBrowseCategoryFilter,
  OutcomeBrowseSort,
  OutcomeCard,
  OutcomeCategory,
} from "@sigla/outcome";
import { projectOutcomeBrowse } from "@sigla/outcome/shell";
import { EmptyState, FilterBar, FilterBarItem } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { Switch } from "@sigla/uikit/ui/switch";

import { OutcomeBrowseCard } from "@/pages/trade/outcome/OutcomeBrowseCard";
import { useNavigate } from "@/platform/routing/useNavigate";
import { PERP_COMPACT_MAX_WIDTH, useIsViewportAtMost } from "@/platform/trade/useTradeLayoutMode";

import { useMinuteNowMs } from "./useMinuteNowMs";

/** 窄屏（官方 ≤1000px）点卡落 `/outcomes/<slug>` 详情页；宽屏直达 `/trade/<slug>`（SIGLA-974 / 1361）。 */
function narrowBrowseHref(slug: string): string {
  return `/outcomes/${slug}`;
}

/** 排序控件只暴露票面要求的成交量 / 即将到期两档（概率排序留给 mobile 筛选 sheet）。 */
const SORT_OPTIONS: ReadonlyArray<OutcomeBrowseSort> = ["volume", "endingSoon"];

export function MarketsOutcomes({
  cards,
  query,
  isLoading,
  isError,
  onRetry,
}: {
  readonly cards: ReadonlyArray<OutcomeCard>;
  readonly query: string;
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly onRetry: () => void;
}) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const isNarrow = useIsViewportAtMost(PERP_COMPACT_MAX_WIDTH);
  const [category, setCategory] = useState<OutcomeBrowseCategoryFilter>("all");
  const [sort, setSort] = useState<OutcomeBrowseSort>("volume");
  const [showEmpty, setShowEmpty] = useState(false);

  const categoryLabels: Readonly<Record<OutcomeCategory, string>> = {
    crypto: t`Crypto`,
    economics: t`Economics`,
    tradfi: t`Tradfi`,
    sports: t`Sports`,
    other: t`Other`,
  };
  const sortLabels: Readonly<Record<OutcomeBrowseSort, string>> = {
    volume: t`24h volume`,
    endingSoon: t`Ending soon`,
    probability: t`Chance`,
  };

  // 只有存在 recurring（带 settlesAt）市场时才需要跑墙钟；排序 / 到期判定归投影。
  const now = useMinuteNowMs(cards.some((card) => card.settlesAt !== undefined));
  const projection = projectOutcomeBrowse({
    cards,
    filters: { category, query, hideEmpty: !showEmpty },
    sort,
    now,
  });
  // 空分类隐藏：选项只来自当前条件下有内容的分类；选中的分类即使被筛空也保留，避免胶囊跳到 All。
  const categoryOptions: ReadonlyArray<OutcomeBrowseCategoryFilter> = [
    "all",
    ...projection.visibleCategories,
  ];
  const visibleCategoryOptions: ReadonlyArray<OutcomeBrowseCategoryFilter> =
    categoryOptions.includes(category) ? categoryOptions : [...categoryOptions, category];

  if (isLoading) {
    return (
      <div aria-hidden="true" className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="rounded-container h-[241px]" />
        ))}
      </div>
    );
  }
  // 无数据且请求失败过：与「筛选为空」的空态区分，不谎报成没有市场。
  if (isError && cards.length === 0) {
    return (
      <EmptyState
        role="alert"
        icon={<AlertTriangle />}
        className="py-16"
        action={
          <Button type="button" variant="outline" size="small" onClick={onRetry}>
            <Trans>Retry</Trans>
          </Button>
        }
      >
        <Trans>Could not load outcomes</Trans>
      </EmptyState>
    );
  }

  const hasFilters = query.trim() !== "" || category !== "all";
  let emptyState: ReactElement | undefined;
  if (projection.cards.length === 0) {
    if (hasFilters) {
      emptyState = (
        <EmptyState role="status" icon={<Search />} className="py-16">
          <Trans>No outcomes match</Trans>
        </EmptyState>
      );
    } else if (cards.length > 0 && !showEmpty) {
      emptyState = (
        <EmptyState
          role="status"
          icon={<Search />}
          className="py-16"
          action={
            <Button type="button" variant="outline" size="small" onClick={() => setShowEmpty(true)}>
              <Trans>Show zero-volume markets</Trans>
            </Button>
          }
        >
          <Trans>Markets with no 24h volume are hidden by default.</Trans>
        </EmptyState>
      );
    } else {
      emptyState = (
        <EmptyState role="status" icon={<Search />} className="py-16">
          <Trans>No outcomes yet</Trans>
        </EmptyState>
      );
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <FilterBar
          aria-label={t`Outcome category`}
          value={category}
          onValueChange={(value) => setCategory(value as OutcomeBrowseCategoryFilter)}
        >
          {visibleCategoryOptions.map((value) => (
            <FilterBarItem
              key={value}
              value={value}
              data-testid={`markets-outcome-category-${value}`}
            >
              {value === "all" ? t`All` : categoryLabels[value]}
            </FilterBarItem>
          ))}
        </FilterBar>
        <FilterBar
          aria-label={t`Sort outcomes`}
          value={sort}
          onValueChange={(value) => setSort(value as OutcomeBrowseSort)}
          className="ml-auto"
        >
          {SORT_OPTIONS.map((value) => (
            <FilterBarItem key={value} value={value} data-testid={`markets-outcome-sort-${value}`}>
              {sortLabels[value]}
            </FilterBarItem>
          ))}
        </FilterBar>
        <Switch
          size="sm"
          checked={showEmpty}
          onCheckedChange={setShowEmpty}
          label={t`Show zero-volume`}
          data-testid="markets-outcome-show-empty"
        />
      </div>

      {emptyState !== undefined ? (
        emptyState
      ) : (
        <div
          data-testid="markets-outcomes"
          className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3"
        >
          {projection.cards.map((card) => (
            <OutcomeBrowseCard
              key={card.identityKey}
              card={card}
              now={now}
              onOpenOutcome={(slug) =>
                navigate(isNarrow ? narrowBrowseHref(slug) : `/trade/${slug}`)
              }
              {...(isNarrow ? { buildHref: narrowBrowseHref } : {})}
            />
          ))}
        </div>
      )}
    </div>
  );
}
