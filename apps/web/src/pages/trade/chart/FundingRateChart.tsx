import { useId, type JSX } from "react";
import { useLingui } from "@lingui/react/macro";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipPayloadEntry,
} from "recharts";

import type { AggregatedMarketFundingRate, MarketFundingRange } from "@sigla/perps";
import {
  formatChartDate,
  formatPercent,
  ratioToPercent,
  safeBN,
  withThousands,
} from "@sigla/shared-kernel";

import {
  formatFundingAxisDate,
  formatFundingAxisPercent,
  getFundingAxisScale,
  selectFundingXAxisTicks,
} from "./fundingChartAxes";
import { fundingRateGradientOffset } from "./fundingRateGradient";

interface FundingRateChartProps {
  readonly range: MarketFundingRange;
  rows: ReadonlyArray<AggregatedMarketFundingRate> | undefined;
}

interface FundingRateChartRow {
  readonly time: number;
  readonly fundingRate: string;
  readonly cumulativeFundingRate: string;
}

interface FundingRateTooltipProps {
  readonly range: MarketFundingRange;
  readonly locale: string;
  readonly active?: boolean;
  readonly label?: number | string;
  readonly payload?: ReadonlyArray<TooltipPayloadEntry>;
  readonly fundingRateLabel: string;
  readonly cumulativeFundingRateLabel: string;
}

interface FundingRateChartPlotProps {
  readonly range: MarketFundingRange;
  readonly locale: string;
  readonly rows: ReadonlyArray<AggregatedMarketFundingRate>;
  readonly fundingRateGradientId: string;
  readonly fundingRateLabel: string;
  readonly cumulativeFundingRateLabel: string;
}

function toChartRows(rows: ReadonlyArray<AggregatedMarketFundingRate>): FundingRateChartRow[] {
  return rows.map((row) => ({
    time: row.time,
    fundingRate: ratioToPercent(row.fundingRate).toFixed(),
    cumulativeFundingRate: ratioToPercent(row.cumulativeFundingRate).toFixed(),
  }));
}

function formatTooltipPercent(value: unknown): string {
  return `${withThousands(formatPercent(String(value), 4))}%`;
}

function FundingRateTooltip({
  range,
  locale,
  active,
  label,
  payload,
  fundingRateLabel,
  cumulativeFundingRateLabel,
}: FundingRateTooltipProps): JSX.Element | null {
  if (!active || label === undefined) return null;

  const fundingRate = payload?.find((entry) => entry.dataKey === "fundingRate")?.value;
  const cumulativeFundingRate = payload?.find(
    (entry) => entry.dataKey === "cumulativeFundingRate",
  )?.value;
  if (fundingRate === undefined || cumulativeFundingRate === undefined) return null;

  return (
    <div
      role="tooltip"
      className="bg-popover text-popover-foreground border-overlay-ring shadow-overlay rounded-container text-label flex flex-col gap-2 border p-2.5"
    >
      <div>{formatChartDate(Number(label), locale, { withTime: range !== "1d" })}</div>
      <div className="flex items-center justify-between gap-3">
        <div className="text-muted-foreground">{fundingRateLabel}</div>
        <div className={safeBN(String(fundingRate)).isLessThan(0) ? "text-short" : "text-long"}>
          {formatTooltipPercent(fundingRate)}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3">
        <div className="text-muted-foreground">{cumulativeFundingRateLabel}</div>
        <div
          className={
            safeBN(String(cumulativeFundingRate)).isLessThan(0) ? "text-short" : "text-long"
          }
        >
          {formatTooltipPercent(cumulativeFundingRate)}
        </div>
      </div>
    </div>
  );
}

function FundingRateChartPlot({
  range,
  locale,
  rows,
  fundingRateGradientId,
  fundingRateLabel,
  cumulativeFundingRateLabel,
}: FundingRateChartPlotProps): JSX.Element {
  const gradientOffset = fundingRateGradientOffset(rows.map((row) => row.fundingRate));
  const chartRows = toChartRows(rows);
  const xAxisTicks = selectFundingXAxisTicks(rows.map((row) => row.time));
  const { fundingAxisScale, cumulativeAxisScale } = getFundingAxisScale(
    chartRows.map((row) => row.fundingRate),
    chartRows.map((row) => row.cumulativeFundingRate),
  );

  return (
    <LineChart data={chartRows} margin={{ top: 8, right: 8, bottom: 0, left: 8 }}>
      <defs>
        <linearGradient id={fundingRateGradientId} x1="0" x2="0" y1="0" y2="1">
          <stop offset={gradientOffset} stopColor="var(--long)" />
          <stop offset={gradientOffset} stopColor="var(--short)" />
        </linearGradient>
      </defs>
      <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" vertical={false} />
      <XAxis
        dataKey="time"
        type="number"
        domain={["dataMin", "dataMax"]}
        ticks={xAxisTicks}
        scale="time"
        interval="preserveEnd"
        minTickGap={40}
        axisLine={false}
        tickLine={false}
        tick={{ fill: "var(--color-muted-foreground)", fontSize: 12 }}
        tickFormatter={formatFundingAxisDate}
      />
      <YAxis
        yAxisId="funding"
        axisLine={false}
        domain={fundingAxisScale.domain}
        ticks={fundingAxisScale.ticks}
        tickLine={false}
        tick={{ fill: "var(--color-muted-foreground)", fontSize: 12 }}
        tickFormatter={(value) => formatFundingAxisPercent(value, fundingAxisScale.step)}
        width={62}
      />
      <YAxis
        yAxisId="cumulative"
        orientation="right"
        axisLine={false}
        domain={cumulativeAxisScale.domain}
        ticks={cumulativeAxisScale.ticks}
        tickLine={false}
        tick={{ fill: "var(--color-muted-foreground)", fontSize: 12 }}
        tickFormatter={(value) => formatFundingAxisPercent(value, cumulativeAxisScale.step)}
        width={62}
      />
      <ReferenceLine
        yAxisId="funding"
        y={0}
        stroke="var(--color-border)"
        strokeDasharray="1 4"
        ifOverflow="hidden"
      />
      <Tooltip
        cursor={{ strokeDasharray: "1 4" }}
        content={
          <FundingRateTooltip
            range={range}
            locale={locale}
            fundingRateLabel={fundingRateLabel}
            cumulativeFundingRateLabel={cumulativeFundingRateLabel}
          />
        }
      />
      <Line
        yAxisId="funding"
        dataKey="fundingRate"
        stroke={`url(#${fundingRateGradientId})`}
        strokeWidth={1.5}
        dot={false}
        activeDot={false}
        type="monotone"
      />
      <Line
        yAxisId="cumulative"
        dataKey="cumulativeFundingRate"
        stroke="var(--color-secondary-foreground)"
        strokeWidth={2}
        dot={false}
        activeDot={false}
        type="monotone"
      />
    </LineChart>
  );
}

export function FundingRateChart({ rows, range }: FundingRateChartProps): JSX.Element | null {
  const { i18n, t } = useLingui();
  const fundingRateGradientId = `funding-rate-gradient-${useId().replace(/:/g, "")}`;
  const fundingRateLabel = t`Funding Rate`;
  const cumulativeFundingRateLabel = t`Cumulative Funding Rate`;

  if (rows === undefined) return null;

  return (
    <div className="flex h-full min-h-0 flex-col px-4 pb-4">
      <div className="min-h-0 flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <FundingRateChartPlot
            range={range}
            locale={i18n.locale}
            rows={rows}
            fundingRateGradientId={fundingRateGradientId}
            fundingRateLabel={fundingRateLabel}
            cumulativeFundingRateLabel={cumulativeFundingRateLabel}
          />
        </ResponsiveContainer>
      </div>
    </div>
  );
}
