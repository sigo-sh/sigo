import * as React from "react";
import {
  Area,
  Bar,
  CartesianGrid,
  Cell,
  Line,
  ComposedChart as RechartsComposedChart,
  ReferenceLine,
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

type SeriesType = "line" | "bar" | "area";

interface ComposedSeriesConfig {
  type: SeriesType;
  dataKey: string;
  color?: string;
  strokeWidth?: number;
  barSize?: number;
  dot?: boolean;
  /** 柱状图正负颜色区分 */
  positiveColor?: string;
  negativeColor?: string;
  /** 面积图填充透明度 */
  fillOpacity?: number;
  lineType?: "monotone" | "linear" | "step";
}

interface ComposedChartProps {
  data: Record<string, unknown>[];
  series: ComposedSeriesConfig[];
  xAxisKey: string;
  xAxisFormatter?: (value: unknown) => string;
  yAxisFormatter?: (value: unknown) => string;
  tooltipFormatter?: (value: unknown, name: string | number | undefined) => [string, string];
  tooltipLabelFormatter?: (label: unknown) => string;
  showGrid?: boolean;
  showTooltip?: boolean;
  showReferenceLine?: boolean;
  referenceLineY?: number;
  height?: number | string;
  className?: string;
  margin?: { top?: number; right?: number; bottom?: number; left?: number };
}

function ComposedChartComponent({
  data,
  series,
  xAxisKey,
  xAxisFormatter,
  yAxisFormatter,
  tooltipFormatter,
  tooltipLabelFormatter,
  showGrid = false,
  showTooltip = true,
  showReferenceLine = false,
  referenceLineY = 0,
  height = 300,
  className,
  margin = DEFAULT_MARGIN,
}: ComposedChartProps) {
  const chartId = React.useId().replace(/:/g, "");

  return (
    <div data-slot="composed-chart" className={cn("w-full", className)} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <RechartsComposedChart data={data} margin={margin}>
          <defs>
            {series
              .filter((s) => s.type === "area")
              .map((s) => {
                const color = s.color ?? CHART_COLORS.primary;
                const gradient = getAreaGradientStops(color, s.fillOpacity ?? 0.3);
                return (
                  <linearGradient
                    key={s.dataKey}
                    id={`composed-gradient-${chartId}-${s.dataKey}`}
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
          {showReferenceLine && (
            <ReferenceLine y={referenceLineY} stroke={CHART_COLORS.reference} strokeWidth={1} />
          )}
          {series.map((s) => {
            if (s.type === "line") {
              return (
                <Line
                  key={s.dataKey}
                  type={s.lineType ?? "monotone"}
                  dataKey={s.dataKey}
                  stroke={s.color ?? CHART_COLORS.primary}
                  strokeWidth={s.strokeWidth ?? 2}
                  dot={s.dot ?? false}
                />
              );
            }
            if (s.type === "bar") {
              const positive = s.positiveColor ?? CHART_COLORS.positive;
              const negative = s.negativeColor ?? CHART_COLORS.negative;
              return (
                <Bar key={s.dataKey} dataKey={s.dataKey} barSize={s.barSize ?? 20}>
                  {data.map((entry, index) => (
                    <Cell
                      // oxlint-disable-next-line react/no-array-index-key -- Cell 与 data 一一对应、同序，图表数据没有稳定 id。
                      key={index}
                      fill={s.color ?? (Number(entry[s.dataKey]) >= 0 ? positive : negative)}
                    />
                  ))}
                </Bar>
              );
            }
            // area
            return (
              <Area
                key={s.dataKey}
                type={s.lineType ?? "monotone"}
                dataKey={s.dataKey}
                stroke={s.color ?? CHART_COLORS.primary}
                strokeWidth={s.strokeWidth ?? 2}
                fill={`url(#composed-gradient-${chartId}-${s.dataKey})`}
              />
            );
          })}
        </RechartsComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

export { ComposedChartComponent as ComposedChart };
export type { ComposedChartProps, ComposedSeriesConfig };
