import { lazy, Suspense, useState, type JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { useActiveCoin, useMarketFundingHistory, type MarketFundingRange } from "@sigla/perps";
import { Button } from "@sigla/uikit/ui/button";
import { Empty, EmptyHeader, EmptyTitle } from "@sigla/uikit/ui/empty";
import { ToggleGroup, ToggleGroupItem } from "@sigla/uikit/ui/toggle-group";

import { FundingChartLegend } from "./FundingChartLegend";

const DEFAULT_RANGE: MarketFundingRange = "8h";
const FundingRateChart = lazy(() =>
  import("./FundingRateChart").then((module) => ({ default: module.FundingRateChart })),
);
const FUNDING_LOADING = (
  <div
    data-testid="funding-chart-loading"
    className="text-muted-foreground text-body-lg flex flex-1 items-center justify-center"
  >
    <Trans>Loading</Trans>
  </div>
);

export function FundingChartPanel(): JSX.Element {
  const { t } = useLingui();
  const coin = useActiveCoin();
  const [range, setRange] = useState<MarketFundingRange>(DEFAULT_RANGE);
  const history = useMarketFundingHistory(coin ?? undefined, range);
  const hasHistory = history.data !== undefined && history.data.length > 0;
  const isLoadingWithoutHistory = !hasHistory && history.isFetching;
  const isErrorWithoutHistory = !hasHistory && !history.isFetching && history.isError;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 justify-end px-4 pt-3">
        <ToggleGroup
          type="single"
          value={range}
          onValueChange={(value) => {
            if (value) setRange(value as MarketFundingRange);
          }}
          variant="text"
          size="sm"
          aria-label={t`Funding interval`}
        >
          <ToggleGroupItem value="1h" aria-label={t`1h`}>
            <Trans>1h</Trans>
          </ToggleGroupItem>
          <ToggleGroupItem value="8h" aria-label={t`8h`}>
            <Trans>8h</Trans>
          </ToggleGroupItem>
          <ToggleGroupItem value="1d" aria-label={t`D`}>
            <Trans>D</Trans>
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <FundingChartLegend />

      {isLoadingWithoutHistory && FUNDING_LOADING}
      {isErrorWithoutHistory && (
        <Empty data-testid="funding-chart-error" className="flex-1">
          <EmptyHeader>
            <EmptyTitle>
              <Trans>Couldn&apos;t load funding data</Trans>
            </EmptyTitle>
          </EmptyHeader>
          <Button
            type="button"
            variant="secondary"
            size="small"
            onClick={() => void history.refetch()}
          >
            <Trans>Retry</Trans>
          </Button>
        </Empty>
      )}
      {!history.isFetching && !history.isError && history.data?.length === 0 && (
        <Empty data-testid="funding-chart-empty" className="flex-1">
          <EmptyHeader>
            <EmptyTitle>
              <Trans>No funding data for this range</Trans>
            </EmptyTitle>
          </EmptyHeader>
        </Empty>
      )}
      {/* Funding 面板挂载时就加载模块；历史未就绪时不画图，避免数据到齐后再首次 suspend。 */}
      <Suspense fallback={hasHistory ? FUNDING_LOADING : null}>
        <FundingRateChart rows={hasHistory ? history.data : undefined} range={range} />
      </Suspense>
    </div>
  );
}
