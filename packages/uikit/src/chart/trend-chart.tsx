"use client";

import * as React from "react";

import { cn } from "@sigla/uikit/lib/utils";

import { CHART_COLORS, getAreaGradientStops } from "./theme";

interface TrendChartProps {
  data: number[];
  /** area = 带渐变填充, line = 纯线条 */
  variant?: "area" | "line";
  width?: number;
  height?: number;
  strokeWidth?: number;
  strokeColor?: string;
  fillOpacity?: number;
  className?: string;
}

function TrendChart({
  data,
  variant = "area",
  width = 136,
  height = 38,
  strokeWidth = 1,
  strokeColor = CHART_COLORS.primary,
  fillOpacity = 0.3,
  className,
}: TrendChartProps) {
  const gradientId = React.useId().replace(/:/g, "");
  const gradient = React.useMemo(
    () => getAreaGradientStops(strokeColor, fillOpacity),
    [fillOpacity, strokeColor],
  );

  const { linePath, areaPath } = React.useMemo(() => {
    if (!data.length) return { linePath: "", areaPath: "" };

    const maxVal = Math.max(...data);
    const minVal = Math.min(...data);
    const paddingBottom = 5;
    const lineMarginTop = 2;
    const maxStop = height - paddingBottom - lineMarginTop;

    let stops: number[];
    if (maxVal !== minVal) {
      const gap = maxVal - minVal;
      stops = data.map((v) =>
        Number((maxStop - ((v - minVal) / gap) * maxStop + lineMarginTop).toFixed(2)),
      );
    } else {
      stops = data.map(() => lineMarginTop);
    }

    const step = stops.length === 1 ? 0 : Number((width / (stops.length - 1)).toFixed(2));
    const points = stops.map((n, i) => `${(i * step).toFixed(2)} ${n}`);

    const line = `M${points[0]}${points
      .slice(1)
      .map((p) => `L${p}`)
      .join("")}`;
    const area = `M-1 ${height}V${stops[0]}${stops.map((n, i) => `L${(i * step).toFixed(2)} ${n}`).join("")}L${width + 1} ${stops[stops.length - 1]}V${height + 1} Z`;

    return { linePath: line, areaPath: area };
  }, [data, width, height]);

  if (!linePath) return null;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width - strokeWidth} ${height - strokeWidth}`}
      xmlns="http://www.w3.org/2000/svg"
      preserveAspectRatio="none"
      className={cn(className)}
    >
      {variant === "area" && (
        <>
          <defs>
            <linearGradient id={gradientId} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop
                offset="0%"
                stopColor={gradient.startColor}
                stopOpacity={gradient.startOpacity}
              />
              <stop offset="100%" stopColor={gradient.endColor} stopOpacity={gradient.endOpacity} />
            </linearGradient>
          </defs>
          <path d={areaPath} fill={`url(#${gradientId})`} stroke="none" />
        </>
      )}
      <path d={linePath} fill="none" stroke={strokeColor} strokeWidth={strokeWidth} />
    </svg>
  );
}

export { TrendChart };
export type { TrendChartProps };
