import { Trans } from "@lingui/react/macro";

export function FundingChartLegend() {
  return (
    <div
      data-testid="funding-chart-legend"
      className="text-label flex shrink-0 items-center px-4 py-3"
    >
      <span className="flex items-center gap-2">
        <span className="flex w-3">
          <span aria-hidden="true" className="bg-long h-0.5 flex-1" />
          <span aria-hidden="true" className="bg-short h-0.5 flex-1" />
        </span>
        <Trans>Funding Rate</Trans>
      </span>
      <span className="ml-auto flex items-center gap-2">
        <span aria-hidden="true" className="bg-foreground h-0.5 w-3" />
        <Trans>Cumulative Funding Rate</Trans>
      </span>
    </div>
  );
}
