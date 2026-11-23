import { describe, expect, it } from "vitest";

import {
  buildChartReplayScripts,
  buildChartTypeScript,
  buildResolutionScript,
  CHART_TYPES,
} from "./chartControls";

describe("chart controls bridge contract", () => {
  it("maps every native chart type to the TradingView v27 SeriesType", () => {
    expect(CHART_TYPES).toEqual([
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
    ]);
  });

  it("serializes each native chart control into its WebView command", () => {
    expect(buildResolutionScript("60")).toBe(
      'window.__setResolution && window.__setResolution("60"); true;',
    );
    expect(buildChartTypeScript("lineWithMarkers")).toBe(
      "window.__setChartType && window.__setChartType(14); true;",
    );
  });

  it("replays the selected interval and chart type without duplicating entity-backed studies", () => {
    expect(
      buildChartReplayScripts({
        resolution: "60",
        chartType: "hlcArea",
      }),
    ).toEqual([
      'window.__setResolution && window.__setResolution("60"); true;',
      "window.__setChartType && window.__setChartType(16); true;",
    ]);
  });
});
