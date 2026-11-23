// WebView host HTML 构建器（K 线）。vanilla `new TradingView.widget(...)`（standalone 全局构建），
// datafeed 来自同目录 datafeed.js（esbuild 打的浏览器 bundle，暴露 window.__siglaCreateDatafeed）——
// datafeed 经 RN bridge 消费宿主共享 HL realtime。M2：蜡烛涨跌色 overrides + 藏 TV 工具栏（原生周期 tab 驱动）+
// 暴露 window.__setResolution 供 RN in-place 切周期（见 PRD §3 决策表 + FINDINGS）。
// `disabled_features` 里两项是照 mockup screen-chart.jsx 收的 TV 自带 chrome：
// - `main_series_scale_menu`：价格轴 stub 上那枚齿轮（时间轴行右下角），稿没有这个入口；
// - `create_volume_indicator_by_default(_once)`：TV 自己会挂一条 Volume（且因 `volume_force_overlay`
//   默认开而压成主图 overlay——该 featureset 只作用于这条默认 study，我方 createStudy 走的是入参）。
//   那条 study 不经我方 study-bridge，指标图例的 VOLUME 键无从对上它、也关不掉它。
//   关掉自动创建，改由 `DEFAULT_STUDY_NAMES` 走同一条 createStudy 路径挂成**独立副图**（照稿），
//   于是「图例高亮 ⇄ 副图存在」两边恒一致，用户也能关掉它。
import type { NumberFormat } from "@sigla/shared-kernel";

import { chartTypeToSeriesType, type ChartType } from "./chartControls";
import { buildChartDrawingHostScript } from "./drawing-bridge/chartDrawingHostScript";
import { buildChartReadoutHostScript } from "./runtime-bridge/chartReadoutHostScript";
import { serializeForJavaScript } from "./serializeForJavaScript";
import { buildChartStudyHostScript } from "./study-bridge/chartStudyHostScript";

/** TradingView 主题相关 override 的唯一产地——初始 HTML 与 in-place 换主题都从这里取，防两处漂移。 */
export interface ChartThemeColors {
  theme: "dark" | "light";
  pageBg: string; // 页面主体背景（palette.bg）—— 图表 pane/body 底色与之对齐，避免割裂
  grid: string; // palette.chartGrid：**不能等于 pageBg**，否则网格整片消失（light 档踩过）
  axisText: string; // palette.chartAxisText
  candleUp: string; // 涨色（longFill：实心填充口径，与 Buy 按钮同源）
  candleDown: string; // 跌色（shortFill：实心填充口径）
}

export function buildChartThemeOverrides(opts: ChartThemeColors): Record<string, string> {
  const grid = opts.grid;
  const text = opts.axisText;
  return {
    "paneProperties.background": opts.pageBg,
    "paneProperties.backgroundType": "solid",
    "paneProperties.vertGridProperties.color": grid,
    "paneProperties.horzGridProperties.color": grid,
    "scalesProperties.textColor": text,
    "mainSeriesProperties.candleStyle.upColor": opts.candleUp,
    "mainSeriesProperties.candleStyle.downColor": opts.candleDown,
    "mainSeriesProperties.candleStyle.borderUpColor": opts.candleUp,
    "mainSeriesProperties.candleStyle.borderDownColor": opts.candleDown,
    "mainSeriesProperties.candleStyle.wickUpColor": opts.candleUp,
    "mainSeriesProperties.candleStyle.wickDownColor": opts.candleDown,
  };
}

/**
 * Volume 指标涨跌柱色（两通道之一：`studies_overrides` / `applyStudiesOverrides` 带指标名前缀，
 * 作用于此后新建的 Volume）。`color.0` = 跌柱、`color.1` = 涨柱（vendor Indicator Overrides 口径）。
 * 量柱取实心填充色（与 Buy/Sell 按钮同值）：`transparency` 归零，否则 TV 默认 50% 会把柱子冲淡。
 */
export function buildVolumeStudiesOverrides(
  opts: ChartThemeColors,
): Record<string, string | number> {
  return {
    "volume.volume.color.0": opts.candleDown,
    "volume.volume.color.1": opts.candleUp,
    "volume.volume.transparency": 0,
  };
}

/**
 * 已在图上的 Volume 实例覆盖（`IStudyApi.applyOverrides` 通道）：不带指标名前缀。
 * 主题 / 配色切换时既要在 widget 层重设默认值，也要逐个实例重涂，否则已存在的量柱不变。
 */
export function buildVolumeIndicatorOverrides(
  opts: ChartThemeColors,
): Record<string, string | number> {
  return {
    "volume.color.0": opts.candleDown,
    "volume.color.1": opts.candleUp,
    "volume.transparency": 0,
  };
}

/**
 * RN → WebView 的 in-place 换主题脚本（SIGLA-520）。**不重建 host document、不重建 datafeed**——
 * 重建会断掉 candle bridge session 并让整张图重新拉一遍历史（AC：主题切换不重启 candle feed）。
 * Volume 的两套 override 一起带过去，换配色时量柱与蜡烛同帧变。
 */
export function buildChartThemeScript(opts: ChartThemeColors): string {
  const overrides = serializeForJavaScript(buildChartThemeOverrides(opts));
  const volumeStudies = serializeForJavaScript(buildVolumeStudiesOverrides(opts));
  const volumeIndicator = serializeForJavaScript(buildVolumeIndicatorOverrides(opts));
  return `window.__setTheme && window.__setTheme(${serializeForJavaScript(opts.theme)}, ${overrides}, ${serializeForJavaScript(opts.pageBg)}, ${volumeStudies}, ${volumeIndicator}); true;`;
}

export interface ChartHostOptions extends ChartThemeColors {
  coin: string;
  szDecimals: number;
  /** 价格精度规则按市场类型分叉（perp / spot 两套 max decimals），透传给 datafeed。 */
  marketKind: "perp" | "spot";
  bridgeSession: string;
  interval: string; // TradingView resolution，如 "15"
  initialChartType: ChartType;
  displayName?: string;
  locale: string;
  /** 数字格式档（ADR-0168）：价格轴分组 / 小数点；切档重建 host document。 */
  numberFormat: NumberFormat;
}

export function buildChartHostHtml(opts: ChartHostOptions): string {
  const {
    coin,
    szDecimals,
    marketKind,
    bridgeSession,
    interval,
    initialChartType,
    theme,
    pageBg,
    displayName,
    locale,
    numberFormat,
  } = opts;
  const bg = pageBg; // 从 token 源传入，勿再硬编码（同 candleUp/Down 机制）
  const dfOpts = serializeForJavaScript({
    coin,
    szDecimals,
    marketKind,
    bridgeSession,
    displayName,
  });
  const hostSession = serializeForJavaScript(bridgeSession);
  const overrides = serializeForJavaScript(buildChartThemeOverrides(opts));
  const volumeOverrides = serializeForJavaScript(buildVolumeStudiesOverrides(opts));
  const volumeInstanceOverrides = serializeForJavaScript(buildVolumeIndicatorOverrides(opts));
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head>
<body style="margin:0;background:${bg}">
<div id="tv" style="position:absolute;inset:0"></div>
<script src="./charting_library.standalone.js"></script>
<script src="./datafeed.js"></script>
<script>
  var hostRuntime = ${hostSession} + ":" + Date.now().toString(36) + ":" + Math.random().toString(36).slice(2);
  function post(tag, type, payload){
    try {
      var message = { tag: tag, type: type, session: ${hostSession}, runtime: hostRuntime };
      if (payload) { Object.keys(payload).forEach(function(key){ message[key] = payload[key]; }); }
      window.ReactNativeWebView.postMessage(JSON.stringify(message));
    } catch (e) {}
  }
  function errorText(error){ return String(error && error.message || error || "Unknown error"); }
  window.addEventListener("error", function(e){ post("TVERR", "host-error", { error: e.message + " @ " + (e.filename||"").split("/").pop() + ":" + e.lineno }); });
  var chartWidget = null, pendingResolution = null, pendingTheme = null, pendingChartType = ${chartTypeToSeriesType(initialChartType)};
  // RN in-place 切周期入口（原生周期 tab 调）：ready 前先存，ready 后立即应用。
  window.__setResolution = function(res){
    if (chartWidget) { chartWidget.activeChart().setResolution(res); }
    else { pendingResolution = res; }
  };
  // RN 图表类型入口：接收 v27 SeriesType；ready 前先存，避免首次 load 丢失当前原生选择。
  window.__setChartType = function(t){
    if (chartWidget) { chartWidget.activeChart().setChartType(t); }
    else { pendingChartType = t; }
  };
  // 量柱配色：widget 层改**此后新建**指标的默认值，已在图上的 Volume 只能逐实例 applyOverrides。
  // 两套 override 由 RN 随主题一起传入（见 buildChartThemeScript）；新建 Volume 时读这份实例覆盖。
  var volumeIndicatorOverrides = ${volumeInstanceOverrides};
  function applyVolumeColors(studiesOv, indicatorOv){
    if (indicatorOv) { volumeIndicatorOverrides = indicatorOv; }
    if (!chartWidget || !studiesOv) return;
    try {
      chartWidget.applyStudiesOverrides(studiesOv);
      var volumeChart = chartWidget.activeChart();
      var studies = volumeChart.getAllStudies();
      for (var i = 0; i < studies.length; i++) {
        if (studies[i].name !== "Volume") continue;
        volumeChart.getStudyById(studies[i].id).applyOverrides(volumeIndicatorOverrides);
      }
    } catch (e) { post("TVERR", "host-error", { error: "VOLUME_ERR " + errorText(e) }); }
  }
  // RN 换主题入口（SIGLA-520）：ready 前先存，ready 后立即应用——同 __setResolution 的排队机制。
  // changeTheme 会把 widget 的内建主题整套换掉，故必须**在其之后**再 applyOverrides 补我们的 token 色，
  // 否则 pane 底色/涨跌色会被内建主题盖回去。
  function applyTheme(t, ov, bg, volumeOv, volumeIndicatorOv){
    document.body.style.background = bg;
    if (!chartWidget) { pendingTheme = [t, ov, bg, volumeOv, volumeIndicatorOv]; return; }
    var finish = function(){
      chartWidget.applyOverrides(ov);
      applyVolumeColors(volumeOv, volumeIndicatorOv);
    };
    try {
      var r = chartWidget.changeTheme(t);
      if (r && typeof r.then === "function") { r.then(finish); }
      else { finish(); }
    } catch (e) { post("TVERR", "host-error", { error: "THEME_ERR " + errorText(e) }); }
  }
  window.__setTheme = function(t, ov, bg, volumeOv, volumeIndicatorOv){ applyTheme(t, ov, bg, volumeOv, volumeIndicatorOv); };
  ${buildChartDrawingHostScript()}
  ${buildChartStudyHostScript()}
  ${buildChartReadoutHostScript()}
  try {
    var pendingTrailingBar = null;
    var latestTrailingBar = null;
    function publishTrailingBar(payload) {
      var chart = chartWidget.activeChart();
      var dwm = { "1d": "1D", "3d": "3D", "1w": "1W", "1M": "1M" };
      var resolution = dwm[payload.interval];
      if (!resolution) { post("TV", "chart-trailing-bar", payload); return; }
      function mapTime() {
        if (latestTrailingBar !== payload || chart.resolution() !== resolution) return;
        // vendor 自己映射公共 crosshair 时间；只导出时间，不回传其 Number 金融值。
        chart.exportData({ from: payload.time / 1000, to: payload.time / 1000,
          includeUserTime: true, includeSeries: false, includedStudies: [] }).then(function(result) {
          if (latestTrailingBar !== payload || chart.resolution() !== resolution) return;
          var row = result.data[result.data.length - 1];
          if (!row || row.length !== 2 || typeof row[1] !== "number" || !isFinite(row[1])) return;
          post("TV", "chart-trailing-bar", { time: payload.time, interval: payload.interval, displayTime: row[1] * 1000 });
        }).catch(function(error) { post("TVERR", "host-error", { error: "TRAILING_TIME_ERR " + errorText(error) }); });
      }
      chart.dataReady(mapTime);
    }
    var datafeedOptions = ${dfOpts};
    datafeedOptions.onTrailingBar = function(time, interval) {
      var payload = { time: time, interval: interval };
      latestTrailingBar = payload;
      // 首屏历史可能早于 chart-ready；先确认 runtime 身份再发布读数投影。
      if (chartWidget) { publishTrailingBar(payload); }
      else { pendingTrailingBar = payload; }
    };
    var datafeed = window.__siglaCreateDatafeed(datafeedOptions);
    var numberFormatting = window.__siglaNumberFormatting(${serializeForJavaScript(numberFormat)});
    var w = new TradingView.widget({
      container: "tv", library_path: ".", symbol: ${serializeForJavaScript(coin)}, interval: ${serializeForJavaScript(interval)},
      datafeed: datafeed, locale: ${serializeForJavaScript(locale)}, autosize: true, theme: ${serializeForJavaScript(theme)},
      loading_screen: { backgroundColor: ${serializeForJavaScript(bg)} },
      overrides: ${overrides},
      studies_overrides: ${volumeOverrides},
      custom_formatters: numberFormatting.custom_formatters, numeric_formatting: numberFormatting.numeric_formatting,
      enabled_features: ["saveload_separate_drawings_storage"],
      disabled_features: ["use_localstorage_for_settings","header_saveload","header_symbol_search","symbol_search_hot_key","header_widget","left_toolbar","legend_widget","timeframes_toolbar","control_bar","context_menus","main_series_scale_menu","create_volume_indicator_by_default","create_volume_indicator_by_default_once"]
    });
    w.onChartReady(function(){
      chartWidget = w;
      if (pendingResolution) { w.activeChart().setResolution(pendingResolution); pendingResolution = null; }
      if (pendingChartType != null) { w.activeChart().setChartType(pendingChartType); pendingChartType = null; }
      if (pendingTheme != null) { var pt = pendingTheme; pendingTheme = null; applyTheme(pt[0], pt[1], pt[2], pt[3], pt[4]); }
      installDrawingObservers(w, w.activeChart());
      installReadoutObservers(w, w.activeChart());
      post("TV", "chart-ready");
      if (pendingTrailingBar) { publishTrailingBar(pendingTrailingBar); pendingTrailingBar = null; }
      post("TV", "study-catalog", { studies: w.getStudiesList() });
    });
  } catch (e) { post("TVERR", "host-error", { error: "CTOR_ERR " + errorText(e) }); }
</script>
</body>
</html>`;
}
