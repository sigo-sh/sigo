// 图表主题常量（通过 CSS 变量自动适配 light/dark）
export const CHART_COLORS = {
  primary: "var(--primary)",
  long: "var(--long, #2EBD85)",
  short: "var(--short, #F6465D)",
  grid: "var(--color-border)",
  axis: "var(--color-muted-foreground)",
  reference: "var(--color-accent)",
  tooltipBg: "var(--popover)",
  tooltipBorder: "var(--overlay-ring)",
  /** hover 时的垂直参考线 */
  cursorLine: "var(--color-accent)",
} as const;

const PRIMARY_AREA_GRADIENT_COLOR = "#16a8aa";
const PRIMARY_AREA_GRADIENT_SOURCES = new Set(
  [
    CHART_COLORS.primary,
    "var(--color-primary, #16a8aa)",
    "var(--color-primary,#16a8aa)",
    PRIMARY_AREA_GRADIENT_COLOR,
    "rgb(0, 206, 95)",
    "rgba(0, 206, 95, 1)",
  ].map((color) => color.replace(/\s+/g, "").toLowerCase()),
);

export function getAreaGradientStops(color: string, fillOpacity: number) {
  const normalizedColor = color.replace(/\s+/g, "").toLowerCase();

  if (PRIMARY_AREA_GRADIENT_SOURCES.has(normalizedColor)) {
    return {
      startColor: PRIMARY_AREA_GRADIENT_COLOR,
      startOpacity: 0.5,
      endColor: PRIMARY_AREA_GRADIENT_COLOR,
      endOpacity: 0,
    };
  }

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
  labelStyle: { color: "var(--color-muted-foreground)", marginBottom: "4px" },
  cursor: { stroke: "none", fill: "var(--chart-cursor-fill, rgba(255, 255, 255, 0.06))" },
} as const;
