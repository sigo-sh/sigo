import type { ReactElement } from "react";
import { useLingui } from "@lingui/react/macro";
import { Area, AreaChart, Tooltip, XAxis, YAxis, type TooltipContentProps } from "recharts";

import { BALANCE_MASK, maskBalance } from "@sigla/trade-settings";
import { ChartContainer, type ChartConfig } from "@sigla/uikit/ui/chart";

import { useMaskBalances } from "@/account";
import { formatSignedUsd, formatUsd } from "@/platform/format/amountFormat";

import type { ChartMetric, ChartRange } from "../types";
import {
  formatPortfolioAxisValue,
  formatPortfolioChartTimestamp,
  getPortfolioAxisWidth,
} from "./chartFormat";
import type { PortfolioChartPoint } from "./displays";

const CHART_CONFIG = {} satisfies ChartConfig;
const CHART_MARGIN = { top: 8, right: 8, bottom: 0, left: 0 };

interface PortfolioTooltipProps {
  readonly active?: TooltipContentProps<number, string>["active"];
  readonly payload?: TooltipContentProps<number, string>["payload"];
  readonly locale: string;
  readonly metric: ChartMetric;
  readonly range: ChartRange;
  readonly maskBalances: boolean;
}

function isPortfolioChartPoint(value: unknown): value is PortfolioChartPoint {
  if (typeof value !== "object" || value === null) return false;
  const point = value as Record<string, unknown>;
  return (
    typeof point["timestamp"] === "number" &&
    typeof point["rawValue"] === "string" &&
    typeof point["plotValue"] === "number"
  );
}

function PortfolioTooltip({
  active,
  payload,
  locale,
  metric,
  range,
  maskBalances,
}: PortfolioTooltipProps): ReactElement | null {
  const point = payload?.[0]?.payload as unknown;
  if (!active || !isPortfolioChartPoint(point)) return null;

  const amount = metric === "value" ? formatUsd(point.rawValue) : formatSignedUsd(point.rawValue);

  return (
    <div
      role="tooltip"
      className="border-overlay-ring bg-popover text-popover-foreground shadow-overlay rounded-container text-label min-w-[132px] border px-2.5 py-2"
    >
      <div className="text-muted-foreground">
        {formatPortfolioChartTimestamp(point.timestamp, locale, range)}
      </div>
      <div className="mt-1 font-medium tabular-nums">{maskBalance(amount, maskBalances)}</div>
    </div>
  );
}

export function PortfolioHistoryChart({
  points,
  color,
  metric,
  range,
}: {
  readonly points: readonly PortfolioChartPoint[];
  readonly color: string;
  readonly metric: ChartMetric;
  readonly range: ChartRange;
}): ReactElement {
  const { i18n, t } = useLingui();
  const maskBalances = useMaskBalances();
  // Y 轴刻度列宽按真实数值算（布局不受遮罩影响），刻度文字遮罩态印掩码而非数字。
  const axisWidth = getPortfolioAxisWidth(points.map((point) => point.plotValue));

  return (
    <ChartContainer
      data-testid="portfolio-history-chart"
      aria-label={t`Portfolio chart`}
      role="group"
      config={CHART_CONFIG}
      className="aspect-auto h-full min-h-[220px] w-full touch-pan-y"
    >
      <AreaChart data={points} margin={CHART_MARGIN} accessibilityLayer>
        <XAxis dataKey="timestamp" hide />
        <YAxis
          dataKey="plotValue"
          domain={["auto", "auto"]}
          tickCount={4}
          allowDecimals={false}
          tickFormatter={(value: number) =>
            maskBalances ? BALANCE_MASK : formatPortfolioAxisValue(value)
          }
          width={axisWidth}
          tickLine={false}
          axisLine={false}
          tick={{ fontSize: 11 }}
        />
        <Tooltip
          content={
            <PortfolioTooltip
              locale={i18n.locale}
              metric={metric}
              range={range}
              maskBalances={maskBalances}
            />
          }
          cursor={{ stroke: "var(--muted-foreground)", strokeOpacity: 0.55, strokeWidth: 1 }}
          isAnimationActive={false}
        />
        <Area
          dataKey="plotValue"
          type="linear"
          stroke={color}
          fill={color}
          fillOpacity={0.12}
          strokeWidth={2.5}
          dot={false}
          activeDot={{ r: 5, fill: color, stroke: "var(--background)", strokeWidth: 2 }}
          connectNulls
          isAnimationActive={false}
        />
      </AreaChart>
    </ChartContainer>
  );
}
