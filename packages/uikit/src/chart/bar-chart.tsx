"use client";

import * as React from "react";
import {
  Bar,
  CartesianGrid,
  Cell,
  BarChart as RechartsBarChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { cn } from "@sigla/uikit/lib/utils";

import { AXIS_STYLE, CHART_COLORS, GRID_STYLE, TOOLTIP_STYLE } from "./theme";

interface BarChartProps {
  data: Record<string, unknown>[];
  dataKey: string;
  xAxisKey: string;
  /** 正值颜色 */
  positiveColor?: string;
  /** 负值颜色 */
  negativeColor?: string;
  /** 固定颜色（不区分正负） */
  color?: string;
  barSize?: number;
  showReferenceLine?: boolean;
  referenceLineY?: number;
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

function BarChartComponent({
  data,
  dataKey,
  xAxisKey,
  positiveColor,
  negativeColor,
  color,
  barSize = 20,
  showReferenceLine = true,
  referenceLineY = 0,
  xAxisFormatter,
  yAxisFormatter,
  tooltipFormatter,
  tooltipLabelFormatter,
  showGrid = false,
  showTooltip = true,
  height = 300,
  className,
  margin = { top: 10, right: 10, bottom: 0, left: 0 },
}: BarChartProps) {
  const longColor = positiveColor ?? CHART_COLORS.long;
  const shortColor = negativeColor ?? CHART_COLORS.short;

  return (
    <div className={cn("w-full", className)} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <RechartsBarChart data={data} margin={margin}>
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
          <Bar dataKey={dataKey} barSize={barSize}>
            {data.map((entry, index) => (
              <Cell
                key={index}
                fill={color ?? (Number(entry[dataKey]) >= 0 ? longColor : shortColor)}
              />
            ))}
          </Bar>
        </RechartsBarChart>
      </ResponsiveContainer>
    </div>
  );
}

export { BarChartComponent as BarChart };
export type { BarChartProps };
