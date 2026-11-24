import * as React from "react";

import { cn } from "../lib/utils.js";

import { CHART_COLORS } from "./theme.js";

interface RingChartProps {
  /** 0–1 之间的进度值 */
  progress: number;
  /** 外圆直径（px） */
  size?: number;
  /** 环形宽度（px） */
  strokeWidth?: number;
  /** 进度条颜色 */
  color?: string;
  /** 轨道颜色 */
  trackColor?: string;
  /** 端点形状 */
  strokeLinecap?: "round" | "butt" | "square";
  /** 环中心内容 */
  children?: React.ReactNode;
  className?: string;
}

function RingChart({
  progress,
  size = 120,
  strokeWidth = 10,
  color = CHART_COLORS.primary,
  trackColor = CHART_COLORS.grid,
  strokeLinecap = "round",
  children,
  className,
}: RingChartProps) {
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(1, progress));
  const offset = circumference * (1 - clamped);

  return (
    <div
      data-slot="ring-chart"
      className={cn("relative inline-flex items-center justify-center", className)}
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        {/* 轨道 */}
        <circle
          data-slot="ring-chart-track"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={trackColor}
          strokeWidth={strokeWidth}
        />
        {/* 进度 */}
        <circle
          data-slot="ring-chart-progress"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap={strokeLinecap}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className="transition-[stroke-dashoffset] duration-300"
        />
      </svg>
      {children && (
        <div className="absolute inset-0 flex items-center justify-center">{children}</div>
      )}
    </div>
  );
}

export { RingChart };
export type { RingChartProps };
