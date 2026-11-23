// 回归：图表背景须由 pageBg（token 源 colors.background）驱动，禁再硬编码近黑色。
// 缺陷背景（M5 grill）：pane bg 曾硬编码 `#0e0e10`（偏蓝）、loading_screen 用 TV 默认 `#131722`，
// 与页面 `#030303` 差一档 → 肉眼几乎同色但真机可见「不融合」的缝。修法 = 全部走传入的 pageBg。
import { describe, expect, it } from "vitest";

import { COLOR_PREFERENCES, UP_TONES } from "@sigla/trade-settings";

import { paletteTable } from "../../../../platform/theme/palette";
import type { ResolvedTheme } from "../../../../platform/theme/themePreference";
import { chartTypeToSeriesType } from "./chartControls";
import {
  buildChartHostHtml,
  buildChartThemeOverrides,
  buildChartThemeScript,
  buildVolumeStudiesOverrides,
  type ChartHostOptions,
} from "./chartHost";

const baseOpts: ChartHostOptions = {
  coin: "BTC",
  marketKind: "perp" as const,
  szDecimals: 5,
  bridgeSession: "fixture-session",
  interval: "15",
  theme: "dark",
  pageBg: "#030303",
  grid: "#1f1f1f",
  axisText: "#9b9b9b",
  candleUp: "#2ebd85",
  candleDown: "#f6465d",
  locale: "en",
  numberFormat: "1,234.56",
  initialChartType: "candles",
};

describe("buildChartHostHtml", () => {
  it("body / pane / loading_screen 背景都等于传入的 pageBg", () => {
    const html = buildChartHostHtml(baseOpts);
    expect(html).toContain("background:#030303"); // body
    expect(html).toContain('"paneProperties.background":"#030303"'); // 主图 pane
    expect(html).toContain('loading_screen: { backgroundColor: "#030303" }'); // 加载屏
  });

  it("不同 pageBg 透传（非写死单一值）", () => {
    const html = buildChartHostHtml({ ...baseOpts, pageBg: "#000000" });
    expect(html).toContain("background:#000000");
    expect(html).toContain('"paneProperties.background":"#000000"');
    expect(html).toContain('loading_screen: { backgroundColor: "#000000" }');
  });

  it("禁硬编码 drift 近黑色（#0e0e10 旧 pane / #131722 TV 默认加载屏）", () => {
    const html = buildChartHostHtml(baseOpts);
    expect(html).not.toContain("#0e0e10");
    expect(html).not.toContain("#131722");
  });

  it("把 app 映射后的 locale 注入 TradingView", () => {
    const html = buildChartHostHtml({ ...baseOpts, locale: "id_ID" });
    expect(html).toContain('locale: "id_ID"');
  });

  it("数字格式档经 WebView 内的 kernel 门面注入价格 formatter 与 decimal_sign（SIGLA-1084）", () => {
    const html = buildChartHostHtml({ ...baseOpts, numberFormat: "1.234,56" });
    expect(html).toContain('window.__siglaNumberFormatting("1.234,56")');
    expect(html).toContain("custom_formatters: numberFormatting.custom_formatters");
    expect(html).toContain("numeric_formatting: numberFormatting.numeric_formatting");
  });

  it("所有 host lifecycle 消息都携带当前 bridge session", () => {
    const html = buildChartHostHtml({ ...baseOpts, bridgeSession: "ETH:en:42" });
    expect(html).toContain('session: "ETH:en:42"');
  });

  it("ready 后从 TradingView runtime 发布完整 study catalog", () => {
    const html = buildChartHostHtml(baseOpts);
    expect(html).toContain("w.getStudiesList()");
    expect(html).toContain('post("TV", "study-catalog", { studies:');
    expect(html).not.toContain("STUDY_NAMES");
  });

  it("按 runtime 名称创建 study，并将成功 entity 或失败结果回传", () => {
    const html = buildChartHostHtml(baseOpts);
    expect(html).toContain("chart.createStudy(request.name, request.forceOverlay === true, false)");
    expect(html).toContain('post("TV", "study-added"');
    expect(html).toContain('post("TV", "study-add-failed"');
    expect(html).toContain("if (id == null)");
  });

  it("Volume 量柱涨跌色随蜡烛入参注入 studies_overrides 与实例覆盖（color.0 跌 / color.1 涨）", () => {
    const html = buildChartHostHtml({
      ...baseOpts,
      candleUp: "#00ff00",
      candleDown: "#ff0000",
    });

    expect(html).toContain(
      'studies_overrides: {"volume.volume.color.0":"#ff0000","volume.volume.color.1":"#00ff00","volume.volume.transparency":0}',
    );
    expect(html).toContain(
      'var volumeIndicatorOverrides = {"volume.color.0":"#ff0000","volume.color.1":"#00ff00","volume.transparency":0};',
    );
  });

  it("新建 Volume 后按当前配色档重涂实例（新建 / 换主题都不落回 TV 默认色）", () => {
    const html = buildChartHostHtml(baseOpts);
    expect(html).toContain(
      'if (request.name === "Volume") {\n            try { chart.getStudyById(id).applyOverrides(volumeIndicatorOverrides); }',
    );
    expect(html).toContain("chartWidget.applyStudiesOverrides(studiesOv)");
    expect(html).toContain('if (studies[i].name !== "Volume") continue;');
  });

  it("换主题脚本同时带 Volume 前缀默认值 + 实例覆盖两套键", () => {
    const script = buildChartThemeScript(baseOpts);
    expect(script).toContain('"volume.volume.color.0":"#f6465d"');
    expect(script).toContain('"volume.volume.color.1":"#2ebd85"');
    expect(script).toContain('"volume.color.0":"#f6465d"');
    expect(script).toContain('"volume.color.1":"#2ebd85"');
    // 量柱实心（同按钮），不吃 TV 默认 50% 透明度。
    expect(script).toContain('"volume.volume.transparency":0');
    expect(script).toContain('"volume.transparency":0');
  });

  it("只以 create 成功回传的 entity id 移除 study", () => {
    const html = buildChartHostHtml(baseOpts);
    expect(html).toContain("chart.removeEntity(request.entityId)");
    expect(html).toContain('post("TV", "study-removed"');
    expect(html).toContain('post("TV", "study-remove-failed"');
  });

  it("把新 market 与当前 interval 一起写入新的 host document", () => {
    const html = buildChartHostHtml({ ...baseOpts, coin: "SOL", interval: "60" });
    expect(html).toContain('symbol: "SOL", interval: "60"');
    expect(html).toContain('"coin":"SOL"');
  });

  it("在发布 chart-ready 前应用恢复的图表类型", () => {
    const html = buildChartHostHtml({ ...baseOpts, initialChartType: "line" });
    const restoredType = `pendingChartType = ${chartTypeToSeriesType("line")}`;

    expect(html).toContain(restoredType);
    expect(html.indexOf("setChartType(pendingChartType)")).toBeLessThan(
      html.indexOf('post("TV", "chart-ready")'),
    );
  });

  it("market identity 进入 inline script 前转义 HTML 边界字符", () => {
    const html = buildChartHostHtml({
      ...baseOpts,
      coin: 'ETH</script><script id="injected">',
      bridgeSession: "ETH\u2028session",
    });

    expect(html).not.toContain('</script><script id="injected">');
    expect(html).not.toContain("ETH\u2028session");
    expect(html).toContain("ETH\\u003c/script\\u003e\\u003cscript");
    expect(html).toContain("ETH\\u2028session");
  });

  it("关闭桌面 context menu 但保留触屏跟踪、pan 与 pinch zoom", () => {
    const html = buildChartHostHtml(baseOpts);
    const disabledFeaturesSource = html.match(/disabled_features: (\[[^\]]+\])/u)?.[1];
    expect(disabledFeaturesSource).toBeDefined();

    const disabledFeatures = JSON.parse(disabledFeaturesSource ?? "[]") as string[];
    expect(disabledFeatures).toContain("context_menus");
    expect(disabledFeatures).not.toEqual(
      expect.arrayContaining([
        "chart_scroll",
        "chart_zoom",
        "handle_scroll",
        "handle_scale",
        "horz_touch_drag_scroll",
        "vert_touch_drag_scroll",
        "pinch_scale",
      ]),
    );
  });

  it("启用独立 drawing state，并暴露 Trend Line、单删和恢复 host 命令", () => {
    const html = buildChartHostHtml(baseOpts);

    expect(html).toContain('enabled_features: ["saveload_separate_drawings_storage"]');
    expect(html).toContain('chartWidget.selectLineTool("trend_line")');
    expect(html).toContain('post("TV", "drawing-tool", { tool: "trend_line", active: true })');
    expect(html).toContain('widget.selectedLineTool() === "trend_line"');
    expect(html).toContain("chart.selection().allSources()");
    expect(html).toContain("isSavableDrawing(chart, selectedUserDrawingId)");
    expect(html).toContain("if (chart.selection().isEmpty()) {");
    expect(html).toContain("selectedUserDrawingId = null;\n      return [];");
    expect(html).toContain("var registeredIds = runtimeRegisteredUserDrawingIds(chart);");
    expect(html).toContain("drawingCount: runtimeRegisteredUserDrawingIds(chart).length");
    expect(html).toContain("return registeredIds.length === 1 ? registeredIds : [];");
    expect(html).toContain("chart.removeEntity(selectedIds[i])");
    expect(html).toContain("chart.dataReady(function() {");
    expect(html).toContain("chart.applyLineToolsState(restored)");
    expect(html).toContain("markRestoredUserDrawings(chart, existingShapeIds)");
    expect(html).toContain("enableUserDrawingSaving(chart, shape.id)");
    expect(html).toContain(
      "drawings.sources !== null && drawings.sources.length === 0 && drawings.groups.length === 0",
    );
    expect(html).toContain('post("TV", "drawings-restored"');
  });

  it("保存、单删和清空只处理 vendor 或 runtime registry 确认的用户 drawing", () => {
    const html = buildChartHostHtml(baseOpts);

    const registryCheck = "if (userDrawingIds[String(entityId)] === true) return true;";
    expect(html.indexOf(registryCheck)).toBeLessThan(
      html.indexOf("chart.getShapeById(entityId).isSavingEnabled()"),
    );
    expect(html).toContain("chart.getShapeById(entityId).isSavingEnabled()");
    expect(html).toContain("null tombstone");
    expect(html).toContain("if (!isSavableDrawing(chart, entityId)) return;");
    expect(html).toContain("chart.getAllShapes().filter(function(shape)");
    expect(html).toContain("var removableIds = removableUserDrawingIds(chart);");
    expect(html).toContain("userDrawingIds[String(sourceId)] = true");
    expect(html).toContain("enableUserDrawingSaving(chart, sourceId)");
    expect(html).toContain('console.warn("Unable to enable drawing persistence for "');
    expect(html).toContain("enableRegisteredUserDrawings(chart);");
    expect(html).toContain("if (hasPendingUserDrawingState(chart))");
    expect(html).toContain("postDrawingState(chart, reason, captureAttempt + 1)");
    expect(html).toContain("drawings: { sources: [], groups: [] }");
    expect(html).not.toContain("chart.removeAllShapes()");
  });

  it("drawing 创建、编辑、撤销和选择变化均发布持久化或可操作状态", () => {
    const html = buildChartHostHtml(baseOpts);

    expect(html).toContain('widget.subscribe("drawing"');
    expect(html).toContain('widget.subscribe("mouse_up"');
    expect(html).toContain('widget.subscribe("undo"');
    expect(html).toContain('widget.subscribe("redo"');
    expect(html).toContain('widget.subscribe("onAutoSaveNeeded"');
    expect(html).toContain('widget.subscribe("drawing_event"');
    expect(html).toContain('drawingEventType === "click"');
    expect(html).toContain("chart.selection().onChanged().subscribe");
    expect(html).toContain('post("TV", "drawing-selection"');
  });
});

// SIGLA-802：蜡烛色跟随配色偏好——12 组矩阵（3 档 × 2 冷暖 × 2 主题）逐组断言
// buildChartThemeOverrides 注入的涨跌/边框/影线色，逐字等于 paletteTable 查表出的
// longFill/shortFill（实心填充口径，与 Buy/Sell 按钮同源）。这是 useKlineChartHost 消费
// useThemeColors() 那条既有链路的产出契约测试——实心蜡烛按语义取填充槽（longFill/shortFill）。
describe("buildChartThemeOverrides（SIGLA-802 配色偏好矩阵）", () => {
  const themes: readonly ResolvedTheme[] = ["dark", "light"];

  for (const theme of themes) {
    for (const preference of COLOR_PREFERENCES) {
      for (const upTone of UP_TONES) {
        it(`${theme} / ${preference} / ${upTone}：蜡烛涨跌/边框/影线色等于 paletteTable 的 longFill/shortFill`, () => {
          const colors = paletteTable.plain.base[theme][preference][upTone];
          const opts = {
            theme,
            pageBg: colors.background,
            grid: colors.chartGrid,
            axisText: colors.chartAxisText,
            candleUp: colors.longFill,
            candleDown: colors.shortFill,
          };
          const overrides = buildChartThemeOverrides(opts);
          const volumeOverrides = buildVolumeStudiesOverrides(opts);

          expect(overrides["mainSeriesProperties.candleStyle.upColor"]).toBe(colors.longFill);
          expect(overrides["mainSeriesProperties.candleStyle.downColor"]).toBe(colors.shortFill);
          expect(overrides["mainSeriesProperties.candleStyle.borderUpColor"]).toBe(colors.longFill);
          expect(overrides["mainSeriesProperties.candleStyle.borderDownColor"]).toBe(
            colors.shortFill,
          );
          expect(overrides["mainSeriesProperties.candleStyle.wickUpColor"]).toBe(colors.longFill);
          expect(overrides["mainSeriesProperties.candleStyle.wickDownColor"]).toBe(
            colors.shortFill,
          );
          expect(volumeOverrides["volume.volume.color.0"]).toBe(colors.shortFill);
          expect(volumeOverrides["volume.volume.color.1"]).toBe(colors.longFill);
        });
      }
    }
  }

  it("不同配色档在同一冷暖轴 + 主题下产出不同蜡烛色（确认真按偏好变，非恒等常量）", () => {
    const dark = paletteTable.plain.base.dark;
    const overridesFor = (preference: (typeof COLOR_PREFERENCES)[number]) => {
      const colors = dark[preference].warm;
      return buildChartThemeOverrides({
        theme: "dark",
        pageBg: colors.background,
        grid: colors.chartGrid,
        axisText: colors.chartAxisText,
        candleUp: colors.longFill,
        candleDown: colors.shortFill,
      });
    };

    const pairs = COLOR_PREFERENCES.map(
      (preference) =>
        [
          overridesFor(preference)["mainSeriesProperties.candleStyle.upColor"],
          overridesFor(preference)["mainSeriesProperties.candleStyle.downColor"],
        ] as const,
    );
    const uniqueUpColors = new Set(pairs.map(([up]) => up));
    expect(uniqueUpColors.size).toBeGreaterThan(1);
  });
});
