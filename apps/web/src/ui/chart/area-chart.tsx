import * as React from "react";
import {
  Area,
  CartesianGrid,
  AreaChart as RechartsAreaChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { cn } from "../lib/utils.ts";
import {
  AXIS_STYLE,
  CHART_COLORS,
  getAreaGradientStops,
  GRID_STYLE,
  TOOLTIP_STYLE,
} from "./theme.ts";

const DEFAULT_MARGIN = { top: 10, right: 10, bottom: 0, left: 0 };

interface AreaSeriesConfig {
  dataKey: string;
  color?: string;
  fillOpacity?: number;
  strokeWidth?: number;
  type?: "monotone" | "linear" | "step";
}

interface AreaChartProps {
  data: Record<string, unknown>[];
  series: AreaSeriesConfig[];
  xAxisKey: string;
  xAxisFormatter?: (value: unknown) => string;
  yAxisFormatter?: (value: unknown) => string;
  tooltipFormatter?: (value: unknown, name: string | number | undefined) => [string, string];
  tooltipLabelFormatter?: (label: unknown) => string;
  showGrid?: boolean;
  showTooltip?: boolean;
  height?: number | string;
  className?: string;
  margin?: { top?: number; right?: number; bottom?: number; left?: number };
}

function AreaChartComponent({
  data,
  series,
  xAxisKey,
  xAxisFormatter,
  yAxisFormatter,
  tooltipFormatter,
  tooltipLabelFormatter,
  showGrid = false,
  showTooltip = true,
  height = 300,
  className,
  margin = DEFAULT_MARGIN,
}: AreaChartProps) {
  const chartId = React.useId().replace(/:/g, "");

  return (
    <div data-slot="area-chart" className={cn("w-full", className)} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <RechartsAreaChart data={data} margin={margin}>
          <defs>
            {series.map((s) => {
              const color = s.color ?? CHART_COLORS.primary;
              const gradient = getAreaGradientStops(color, s.fillOpacity ?? 0.3);
              return (
                <linearGradient
                  key={s.dataKey}
                  id={`gradient-${chartId}-${s.dataKey}`}
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="1"
                >
                  <stop
                    offset="0%"
                    stopColor={gradient.startColor}
                    stopOpacity={gradient.startOpacity}
                  />
                  <stop
                    offset="100%"
                    stopColor={gradient.endColor}
                    stopOpacity={gradient.endOpacity}
                  />
                </linearGradient>
              );
            })}
          </defs>
          {showGrid && <CartesianGrid {...GRID_STYLE} />}
          <XAxis
            dataKey={xAxisKey}
            {...AXIS_STYLE}
            {...(xAxisFormatter && { tickFormatter: xAxisFormatter })}
          />
          <YAxis {...AXIS_STYLE} {...(yAxisFormatter && { tickFormatter: yAxisFormatter })} />
          {showTooltip && (
            <Tooltip
              {...TOOLTIP_STYLE}
              {...(tooltipFormatter && { formatter: tooltipFormatter })}
              {...(tooltipLabelFormatter && { labelFormatter: tooltipLabelFormatter })}
            />
          )}
          {series.map((s) => (
            <Area
              key={s.dataKey}
              type={s.type ?? "monotone"}
              dataKey={s.dataKey}
              stroke={s.color ?? CHART_COLORS.primary}
              strokeWidth={s.strokeWidth ?? 2}
              fill={`url(#gradient-${chartId}-${s.dataKey})`}
            />
          ))}
        </RechartsAreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export { AreaChartComponent as AreaChart };
export type { AreaChartProps, AreaSeriesConfig };
