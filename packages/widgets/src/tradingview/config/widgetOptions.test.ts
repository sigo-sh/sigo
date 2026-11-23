import { describe, expect, it } from "vitest";

import { CHART_SURFACE } from "./chartSurface";
import {
  buildOverrides,
  buildVolumeIndicatorOverrides,
  buildVolumeStudiesOverrides,
  DISABLED_FEATURES,
  ENABLED_FEATURES,
  FAVORITE_INTERVALS,
  TIME_FRAMES,
} from "./widgetOptions";

describe("TradingView 默认 chrome", () => {
  it("对齐官方的常驻周期与底部时间范围", () => {
    expect(FAVORITE_INTERVALS).toEqual(["5", "60", "1D"]);
    expect(TIME_FRAMES).toEqual([
      { text: "5y", resolution: "1W" },
      { text: "1y", resolution: "1W" },
      { text: "6m", resolution: "120" },
      { text: "3m", resolution: "60" },
      { text: "1m", resolution: "30" },
      { text: "5d", resolution: "5" },
      { text: "1d", resolution: "1" },
    ]);
  });

  it("启用原生 Quick Search / Fullscreen，隐藏 Undo / Redo，默认展开画线栏", () => {
    expect(DISABLED_FEATURES).toContain("header_undo_redo");
    expect(DISABLED_FEATURES).not.toContain("header_quick_search");
    expect(DISABLED_FEATURES).not.toContain("header_fullscreen_button");
    expect(ENABLED_FEATURES).not.toContain("hide_left_toolbar_by_default");
  });

  it("量柱跟蜡烛同一套涨跌色：跌 color.0 / 涨 color.1，默认值与实例两种键形", () => {
    const candle = { up: "#00ff00", down: "#ff0000" };
    expect(buildVolumeStudiesOverrides("dark", candle)).toEqual({
      "volume.volume.color.0": "#ff0000",
      "volume.volume.color.1": "#00ff00",
    });
    expect(buildVolumeIndicatorOverrides("dark", candle)).toEqual({
      "volume.color.0": "#ff0000",
      "volume.color.1": "#00ff00",
    });
    // 不传配色档时与蜡烛走同一份主题回退色。
    const fallback = buildOverrides("light");
    expect(buildVolumeStudiesOverrides("light")).toEqual({
      "volume.volume.color.0": fallback["mainSeriesProperties.candleStyle.downColor"],
      "volume.volume.color.1": fallback["mainSeriesProperties.candleStyle.upColor"],
    });
  });
});

describe("TradingView persistence features", () => {
  it("启用按 ticker 独立保存画线的 vendor 能力", () => {
    expect(ENABLED_FEATURES).toContain("saveload_separate_drawings_storage");
  });
});

describe("buildOverrides", () => {
  it("注入的 candle 色映射到蜡烛 body/border/wick 的涨跌 override", () => {
    const o = buildOverrides("dark", { up: "#ea0070", down: "#74a700" });
    expect(o["mainSeriesProperties.candleStyle.upColor"]).toBe("#ea0070");
    expect(o["mainSeriesProperties.candleStyle.downColor"]).toBe("#74a700");
    expect(o["mainSeriesProperties.candleStyle.borderUpColor"]).toBe("#ea0070");
    expect(o["mainSeriesProperties.candleStyle.borderDownColor"]).toBe("#74a700");
    expect(o["mainSeriesProperties.candleStyle.wickUpColor"]).toBe("#ea0070");
    expect(o["mainSeriesProperties.candleStyle.wickDownColor"]).toBe("#74a700");
  });

  it("背景/网格仍按 dark/light 主题，不受 candle 影响", () => {
    const dark = buildOverrides("dark", { up: "#ea0070", down: "#74a700" });
    const light = buildOverrides("light", { up: "#ea0070", down: "#74a700" });
    expect(dark["paneProperties.background"]).toBe(CHART_SURFACE.dark);
    expect(light["paneProperties.background"]).toBe(CHART_SURFACE.light);
  });

  it("不传 candle 时回退主题内置涨跌色（保底）", () => {
    const o = buildOverrides("dark");
    expect(o["mainSeriesProperties.candleStyle.upColor"]).toBe("#1ec490");
    expect(o["mainSeriesProperties.candleStyle.downColor"]).toBe("#ee4f5b");
  });
});
