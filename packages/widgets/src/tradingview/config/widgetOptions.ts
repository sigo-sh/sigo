/**
 * TradingView widget 配置（MVP）。
 *
 * - features：禁用业务无关的 saveload / settings / screenshot / compare，保留原生
 *   周期、画线、Quick Search 与 Fullscreen 交互
 * - overrides：背景/网格按 dark/light 主题；**蜡烛涨跌色跟随配色档**（由壳解析具体色值
 *   经 buildOverrides 注入，widget iframe 读不到 CSS `--long/--short`）
 */
import {
  CHARTING_LIBRARY_PATH,
  type ChartingLibraryFeatureset,
  type ChartPropertiesOverrides,
  type LanguageCode,
  type ResolutionString,
  type StudyOverrides,
  type TimeFrameItem,
  type TradingTerminalFeatureset,
  type VolumeIndicatorOverrides,
} from "@sigla/charting-library";
import { toPriceScale } from "@sigla/charting-library/datafeed";
import { toTradingViewLocale } from "@sigla/i18n-locales";

import type { CandleColors, TradingViewTheme } from "../types";
import { CHART_SURFACE } from "./chartSurface";
import { customCssText } from "./customCssText";

/**
 * 通过 data: URL 把 custom.css 注入 TV widget iframe，覆盖 platform/pane 背景等
 * CSS 变量，避免 toolbar / scale / timeAxis 与 chart pane 出现色差（移植自 perp-dex-old）。
 */
export const CUSTOM_CSS_URL = "data:text/css;charset=utf-8," + encodeURIComponent(customCssText);

export const DEFAULT_INTERVAL = "60" as ResolutionString;

/**
 * 顶部周期快捷区默认收藏（5m / 1h / D）——对齐 HL 官方：
 * 平铺成快捷按钮，其余周期收进原生分类下拉。
 *
 * 注意 TV 优先级：localStorage 里已有的 favorites 会盖过此默认（官方文档），
 * 故这里只作「空 localStorage 时的初始收藏」，用户星标自定义会持久化。
 */
export const FAVORITE_INTERVALS = ["5", "60", "1D"] as ResolutionString[];

/** 底部时间范围；`6m` 使用既有 2h candle resolution，不引入新的 HL interval。 */
export const TIME_FRAMES: TimeFrameItem[] = [
  { text: "5y", resolution: "1W" as ResolutionString },
  { text: "1y", resolution: "1W" as ResolutionString },
  { text: "6m", resolution: "120" as ResolutionString },
  { text: "3m", resolution: "60" as ResolutionString },
  { text: "1m", resolution: "30" as ResolutionString },
  { text: "5d", resolution: "5" as ResolutionString },
  { text: "1d", resolution: "1" as ResolutionString },
];

export const DISABLED_FEATURES: ChartingLibraryFeatureset[] = [
  "header_symbol_search",
  "symbol_search_hot_key",
  "show_interval_dialog_on_key_press",
  "border_around_the_chart",
  "header_saveload",
  "remove_library_container_border",
  "volume_force_overlay",
  "save_chart_properties_to_local_storage",
  "save_shortcut",
  "header_undo_redo",
  "header_screenshot",
  "header_settings",
  "header_compare",
  // vendor 未入类型的混淆 featureset（`charting_library_base` 默认开）：图表就绪后按 2% 采样注入
  // `//www.google-analytics.com/analytics.js`。CSP 不放行它（桌面端 `app://` 下还会解析成
  // `app://www.google-analytics.com/…`），关掉免得随机冒 CSP 违规、也不把用户行为报给 TradingView 的 GA。
  "14851" as ChartingLibraryFeatureset,
];

/**
 * `chart_crosshair_menu` 恒开（快捷下单 Plus Button 的承载）：它只能构造期给，而
 * widget 是跨 kind 常驻单实例（ADR-0085 D7）——按「当前 kind 有没有快捷下单」开关它
 * 就等于切 kind 重建图表。Plus Button 本身的可见性走运行时 `setPlusEnabled`。
 */
export const ENABLED_FEATURES: TradingTerminalFeatureset[] = [
  "items_favoriting",
  "chart_crosshair_menu",
  "saveload_separate_drawings_storage",
];

interface ThemePalette {
  readonly background: string;
  readonly grid: string;
  readonly text: string;
  /** 蜡烛涨/跌色仅作 fallback（生产路径由配色档经 candle 注入）。 */
  readonly up: string;
  readonly down: string;
  readonly border: string;
}

const PALETTES: Readonly<Record<TradingViewTheme, ThemePalette>> = {
  dark: {
    // 图表背景对齐 `--card`（单一事实源 CHART_SURFACE，与面板/盘口背景一致）。
    background: CHART_SURFACE.dark,
    grid: "#1f1f1f",
    text: "#9b9b9b",
    up: "#1ec490",
    down: "#ee4f5b",
    border: "#1f1f1f",
  },
  light: {
    background: CHART_SURFACE.light, // 对齐 --card(light) 中性白，去掉原 #eff9f4 薄荷绿底
    grid: "#e6e6e6",
    text: "#606060",
    up: "#1ec490",
    down: "#ee4f5b",
    border: "#e6e6e6",
  },
};

/**
 * 背景/网格/文字按 dark/light 主题取自 PALETTES；**蜡烛涨/跌色跟随配色档**——由壳从
 * `useCandleColors()` 解析后经 `candle` 注入（widget iframe 读不到 CSS `--long/--short`）。
 * 不传 candle 时回退 PALETTES 的涨跌色（保底，不应在生产路径发生）。
 */
function resolveCandleColors(theme: TradingViewTheme, candle?: CandleColors): CandleColors {
  const p = PALETTES[theme];
  return { up: candle?.up ?? p.up, down: candle?.down ?? p.down };
}

export function buildOverrides(
  theme: TradingViewTheme,
  candle?: CandleColors,
): Partial<ChartPropertiesOverrides> {
  const p = PALETTES[theme];
  const { up, down } = resolveCandleColors(theme, candle);
  return {
    "paneProperties.background": p.background,
    "paneProperties.backgroundType": "solid",
    "paneProperties.vertGridProperties.color": p.grid,
    "paneProperties.horzGridProperties.color": p.grid,
    "scalesProperties.textColor": p.text,
    "mainSeriesProperties.candleStyle.upColor": up,
    "mainSeriesProperties.candleStyle.downColor": down,
    "mainSeriesProperties.candleStyle.borderUpColor": up,
    "mainSeriesProperties.candleStyle.borderDownColor": down,
    "mainSeriesProperties.candleStyle.wickUpColor": up,
    "mainSeriesProperties.candleStyle.wickDownColor": down,
  };
}

/**
 * 成交量柱跟蜡烛同一套涨跌色（与 `buildOverrides` 同源，不另写色值）。TV Volume 指标的
 * `color.0` = 跌柱、`color.1` = 涨柱（默认绿的那条是 index 1，官方 Indicator Overrides 文档）。
 *
 * 两种键形对应两条 vendor 通道：
 * - `buildVolumeStudiesOverrides`：`studies_overrides` / `applyStudiesOverrides` 用的**默认值**，
 *   带 `volume.` 指标名前缀；只作用于此后新建的 Volume（官方：只影响调用之后创建的指标）。
 * - `buildVolumeIndicatorOverrides`：`IStudyApi.applyOverrides` 用的**已上图实例**覆盖，不带前缀；
 *   saved_data 恢复出来的 Volume 与换配色时已在图上的 Volume 都只能走这条。
 */
export function buildVolumeStudiesOverrides(
  theme: TradingViewTheme,
  candle?: CandleColors,
): Partial<StudyOverrides> {
  const { up, down } = resolveCandleColors(theme, candle);
  return { "volume.volume.color.0": down, "volume.volume.color.1": up };
}

export function buildVolumeIndicatorOverrides(
  theme: TradingViewTheme,
  candle?: CandleColors,
): Partial<VolumeIndicatorOverrides> {
  const { up, down } = resolveCandleColors(theme, candle);
  return { "volume.color.0": down, "volume.color.1": up };
}

/**
 * 展示小数位 → TV `pricescale`。**两条通道都得用它、且必须给出同一个值**：
 * `resolveSymbol` 的 `LibrarySymbolInfo.pricescale`，与下面就地覆盖用的 `minTick`。
 */
/**
 * 价格轴小数位的**就地**覆盖（ADR-0085 D1）。构造期的小数位由 `resolveSymbol` 的
 * `pricescale` 给；同一符号内 mark/mid 价跨量级导致小数位变化时，符号不换、
 * `resolveSymbol` 不重跑，只能靠这条 override 就地改。
 *
 * 格式 `priceScale,minMove,frac`（vendor typings `charting_library.d.ts:2809` 官方示例）。
 * ⚠️ 该 override 是 chart 级、跨 `setSymbol` 存活 —— 一旦用过就必须持续跟当前符号的
 * 小数位同步，否则会拿旧值盖住新符号的 `pricescale`。
 */
export function buildMinTickOverride(priceDecimals: number): Partial<ChartPropertiesOverrides> {
  return { "mainSeriesProperties.minTick": `${toPriceScale(priceDecimals)},1,false` };
}

export function buildLoadingScreen(theme: TradingViewTheme): {
  backgroundColor: string;
  foregroundColor: string;
} {
  const p = PALETTES[theme];
  return {
    backgroundColor: p.background,
    foregroundColor: theme === "dark" ? "#7d7d7d" : "#999999",
  };
}

/** TradingView i18n locale 与 app `lang`（如 zh-CN / en-US）对齐到 2 字母 / 自定义。 */
export function langToTvLocale(lang: string): LanguageCode {
  return toTradingViewLocale(lang);
}

export const LIBRARY_PATH = CHARTING_LIBRARY_PATH;
