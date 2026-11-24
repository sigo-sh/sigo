// 图表主题常量（通过 CSS 变量自动适配 light/dark）。
// Herdbeat 没有交易涨跌词汇：正负值统一走通用 success / destructive 语义色。
export const CHART_COLORS = {
  primary: "var(--chart-1)",
  positive: "var(--success)",
  negative: "var(--destructive)",
  grid: "var(--chart-grid)",
  axis: "var(--chart-axis-text)",
  reference: "var(--color-border)",
  tooltipBg: "var(--popover)",
  tooltipBorder: "var(--overlay-ring)",
  /** hover 时的垂直参考线 */
  cursorLine: "var(--color-border)",
} as const;

/** 面积图渐变：从实色到同色透明，颜色由调用方决定。 */
export function getAreaGradientStops(color: string, fillOpacity: number) {
  return {
    startColor: color,
    startOpacity: fillOpacity,
    endColor: color,
    endOpacity: 0,
  };
}

export const AXIS_STYLE = {
  stroke: "0",
  tick: { fill: CHART_COLORS.axis, fontSize: 12 },
  tickLine: false,
  axisLine: false,
} as const;

export const GRID_STYLE = {
  strokeDasharray: "3 3",
  stroke: CHART_COLORS.grid,
  vertical: false,
} as const;

export const TOOLTIP_STYLE = {
  contentStyle: {
    backgroundColor: CHART_COLORS.tooltipBg,
    borderRadius: "12px",
    border: `1px solid ${CHART_COLORS.tooltipBorder}`,
    padding: "8px",
    fontSize: "12px",
    color: "var(--popover-foreground)",
    boxShadow: "var(--elevation-overlay)",
  },
  itemStyle: { color: "var(--popover-foreground)" },
  labelStyle: { color: "var(--chart-axis-text)", marginBottom: "4px" },
  cursor: { stroke: "none", fill: "var(--chart-cursor-fill, rgba(255, 255, 255, 0.06))" },
} as const;

/** 图表默认外边距；模块级常量，默认参数引用稳定。 */
export const DEFAULT_MARGIN = { top: 10, right: 10, bottom: 0, left: 0 };
