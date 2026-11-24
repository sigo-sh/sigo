import {
  CartesianGrid,
  Line,
  LineChart as RechartsLineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { cn } from "../lib/utils.ts";
import { AXIS_STYLE, CHART_COLORS, GRID_STYLE, TOOLTIP_STYLE } from "./theme.ts";

const DEFAULT_MARGIN = { top: 10, right: 10, bottom: 0, left: 0 };

interface LineSeriesConfig {
  dataKey: string;
  color?: string;
  strokeWidth?: number;
  dot?: boolean;
  type?: "monotone" | "linear" | "step";
}

interface LineChartProps {
  data: Record<string, unknown>[];
  series: LineSeriesConfig[];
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

function LineChartComponent({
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
}: LineChartProps) {
  return (
    <div data-slot="line-chart" className={cn("w-full", className)} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <RechartsLineChart data={data} margin={margin}>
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
            <Line
              key={s.dataKey}
              type={s.type ?? "monotone"}
              dataKey={s.dataKey}
              stroke={s.color ?? CHART_COLORS.primary}
              strokeWidth={s.strokeWidth ?? 2}
              dot={s.dot ?? false}
            />
          ))}
        </RechartsLineChart>
      </ResponsiveContainer>
    </div>
  );
}

export { LineChartComponent as LineChart };
export type { LineChartProps, LineSeriesConfig };
