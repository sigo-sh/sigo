// 与 vendored TradingView v27 `SeriesType` 保持逐项一致；RN 只传数值，不把 vendor API 带进组件。
export const CHART_TYPES = [
  { type: "bars", seriesType: 0 },
  { type: "candles", seriesType: 1 },
  { type: "hollowCandles", seriesType: 9 },
  { type: "line", seriesType: 2 },
  { type: "lineWithMarkers", seriesType: 14 },
  { type: "stepLine", seriesType: 15 },
  { type: "area", seriesType: 3 },
  { type: "hlcArea", seriesType: 16 },
  { type: "baseline", seriesType: 10 },
  { type: "columns", seriesType: 13 },
  { type: "highLow", seriesType: 12 },
  { type: "heikinAshi", seriesType: 8 },
] as const;

export type ChartType = (typeof CHART_TYPES)[number]["type"];

export const DEFAULT_CHART_TYPE: ChartType = "candles";

export interface ChartControlState {
  resolution: string;
  chartType: ChartType;
}

export function chartTypeToSeriesType(type: ChartType): number {
  const descriptor = CHART_TYPES.find((candidate) => candidate.type === type);
  if (descriptor === undefined) throw new Error(`Unsupported chart type: ${type}`);
  return descriptor.seriesType;
}

export function buildResolutionScript(resolution: string): string {
  return `window.__setResolution && window.__setResolution(${JSON.stringify(resolution)}); true;`;
}

export function buildChartTypeScript(type: ChartType): string {
  return `window.__setChartType && window.__setChartType(${chartTypeToSeriesType(type)}); true;`;
}

export function buildChartReplayScripts(state: ChartControlState): ReadonlyArray<string> {
  const scripts = [buildResolutionScript(state.resolution)];
  if (state.chartType !== DEFAULT_CHART_TYPE) scripts.push(buildChartTypeScript(state.chartType));
  return scripts;
}
