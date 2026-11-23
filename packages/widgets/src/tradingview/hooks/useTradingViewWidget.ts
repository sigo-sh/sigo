/**
 * 创建 / 销毁 TradingView Widget 单例。
 *
 * 生命周期契约（ADR-0085：常驻单实例 + in-place 输入变更）：
 * 1. 创建 datafeed 实例（多符号；符号元信息走壳注入的 resolver）
 * 2. new widget(options)
 * 3. onChartReady → setReady(true)
 * 4. **切 ticker 走 `activeChart().setSymbol()` 就地换符号，不重建**——用户当前周期 /
 *    指标 / 缩放保留，用户画线按 ticker 保存与恢复；`ready` 不回落故切币期间不出 loading 遮罩
 * 5. **theme / candleColors / priceDecimals 同样就地施加**（`changeTheme` + `applyOverrides`；
 *    量柱涨跌色另走 `applyStudiesOverrides` + 已上图 Volume 的 `IStudyApi.applyOverrides`）
 * 6. cleanup → widget.remove()
 *
 * 该实例**跨 kind 常驻**（perp / spot / outcome 共用一个，ADR-0085 D7）：快捷下单是 perp
 * 专属能力，故它的两个构造期开关（crosshair menu feature、工具栏齿轮）不能随 kind 变——
 * feature 恒开 + Plus Button 走运行时 `setPlusEnabled`，齿轮改由独立 effect 动态装 / 卸。
 *
 * **唯一仍走整体重建的输入轴 = `lang`**（调用方给整棵子树打 `key`）：TV `locale` 只能
 * 构造期给，v27 无 in-place API（vendor typings 里没有任何 setLocale/changeLocale）；
 * 切语言极低频，重建可接受——这是已知取舍，不是遗漏（ADR-0085 D1）。
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  widget,
  type IChartingLibraryWidget,
  type IChartWidgetApi,
  type ResolutionString,
} from "@sigla/charting-library";
import {
  createCandleDatafeed,
  CUSTOM_FORMATTERS,
  getBrowserTimezone,
  toPriceScale,
  type CandleChartSymbolResolver,
} from "@sigla/charting-library/datafeed";
import { numberSeparators } from "@sigla/shared-kernel";

import {
  buildLoadingScreen,
  buildMinTickOverride,
  buildOverrides,
  buildVolumeIndicatorOverrides,
  buildVolumeStudiesOverrides,
  CUSTOM_CSS_URL,
  DEFAULT_INTERVAL,
  DISABLED_FEATURES,
  ENABLED_FEATURES,
  FAVORITE_INTERVALS,
  langToTvLocale,
  LIBRARY_PATH,
  TIME_FRAMES,
} from "../config/widgetOptions";
import { drawHorizontalLine } from "../integration/horizontalLine";
import { observeChartChrome } from "../integration/observeChartChrome";
import {
  installQuickOrderChartBridge,
  installQuickOrderSettingsButton,
  type QuickOrderChartBridge,
} from "../integration/quickOrderBridge";
import {
  applyOverlays,
  createOverlayRegistry,
  removeOverlays,
  resetOverlayRegistry,
} from "../overlay/applyOverlays";
import { toTradeMarks } from "../overlay/tradeMarks";
import {
  loadChartDrawings,
  loadChartLayout,
  saveChartDrawings,
  saveChartLayout,
} from "../persistence/chartStateStorage";
import { filterSavableLineTools } from "../persistence/savableLineTools";
import type {
  CandleColors,
  ChartChromeState,
  ChartHorizontalLineRequest,
  ChartOrderLine,
  ChartOrderLineCancelPayload,
  ChartOrderLineMovePayload,
  ChartPositionLine,
  ChartQuickOrderPoint,
  ChartToolbarAnchor,
  ChartTradeMarker,
  TradingViewTheme,
} from "../types";

const FINAL_LAYOUT_SAVE_TIMEOUT_MS = 1_000;

/** `getAllStudies()` 里内置成交量指标的名字（官方 Indicator Overrides 文档示例同此口径）。 */
const VOLUME_STUDY_NAME = "Volume";

/**
 * 量柱涨跌色就地生效，两条都要：`applyStudiesOverrides` 只改**此后新建**指标的默认值
 * （官方文档原话），已在图上的 Volume（含 saved_data 恢复出来的）只能逐个 `IStudyApi.applyOverrides`。
 */
function applyVolumeColors(
  widgetInstance: IChartingLibraryWidget,
  theme: TradingViewTheme,
  candle: CandleColors | undefined,
): void {
  widgetInstance.applyStudiesOverrides(buildVolumeStudiesOverrides(theme, candle));
  const chart = widgetInstance.activeChart();
  const overrides = buildVolumeIndicatorOverrides(theme, candle);
  for (const study of chart.getAllStudies()) {
    if (study.name !== VOLUME_STUDY_NAME) continue;
    chart.getStudyById(study.id).applyOverrides(overrides);
  }
}

function persistChartState(
  widgetInstance: IChartingLibraryWidget,
  ticker: string,
  onLayoutCaptureSettled?: () => void,
): void {
  try {
    const chart = widgetInstance.activeChart();
    // 只存用户画线：快捷下单辅助线带 disableSave，被这道过滤挡在存储外（SIGLA-223）。
    saveChartDrawings(ticker, filterSavableLineTools(chart, chart.getLineToolsState()));
  } catch (error) {
    console.warn("[tradingview] failed to capture drawings", error);
  }

  try {
    widgetInstance.save(
      (state) => {
        try {
          saveChartLayout(state);
        } finally {
          onLayoutCaptureSettled?.();
        }
      },
      { includeDrawings: false },
    );
  } catch (error) {
    console.warn("[tradingview] failed to capture layout", error);
    onLayoutCaptureSettled?.();
  }
}

async function restoreChartDrawings(chart: IChartWidgetApi, ticker: string): Promise<void> {
  chart.removeAllShapes();
  const drawings = loadChartDrawings(ticker);
  if (!drawings) return;
  try {
    await chart.applyLineToolsState(drawings);
  } catch (error) {
    console.warn("[tradingview] failed to restore drawings", error);
  }
}

interface MutableRef<T> {
  current: T;
}

function canPersistChartState(
  pendingTickerRef: MutableRef<string | null>,
  drawingsRestorePendingRef: MutableRef<boolean>,
): boolean {
  return pendingTickerRef.current === null && !drawingsRestorePendingRef.current;
}

function startDrawingsRestore(
  chart: IChartWidgetApi,
  ticker: string,
  epochRef: MutableRef<number>,
  pendingRef: MutableRef<boolean>,
): void {
  const restoreEpoch = ++epochRef.current;
  pendingRef.current = true;
  void restoreChartDrawings(chart, ticker).finally(() => {
    if (epochRef.current !== restoreEpoch) return;
    pendingRef.current = false;
  });
}

export interface UseTradingViewWidgetArgs {
  readonly container: HTMLElement | null;
  /** 当前符号（`<namespace>:<symbol>`，壳用 `encodeChartTicker` 编码）；变化走 in-place setSymbol。 */
  readonly ticker: string;
  /** 壳注入的符号元信息解析器（展示名 / 价格小数位 / candle feed）。 */
  readonly symbolResolver: CandleChartSymbolResolver;
  /** 深浅色主题；变化走 in-place `changeTheme`。 */
  readonly theme: TradingViewTheme;
  /** K线与量柱涨/跌色（壳从配色档解析注入）；变化走 in-place `applyOverrides` / `applyStudiesOverrides`。 */
  readonly candleColors?: CandleColors | undefined;
  /** app locale；**唯一仍需整体重建的输入轴**，调用方据此打 `key`。 */
  readonly lang: string;
  readonly onChromeChange?: ((state: ChartChromeState) => void) | undefined;
  /** 当前持仓的持仓线 + 强平线（中立 shape）；null/缺省时图上无持仓叠加层。 */
  readonly positionLine?: ChartPositionLine | null | undefined;
  /** 当前市场挂单线 + TP/SL 线（中立 shape）；缺省时无挂单叠加层。 */
  readonly orderLines?: readonly ChartOrderLine[] | undefined;
  /** 返回 false 时 vendor 立即把手势移动的线复位到当前权威价格。 */
  readonly onOrderLineMove?:
    ((payload: ChartOrderLineMovePayload) => boolean | void | Promise<boolean | void>) | undefined;
  readonly onOrderLineCancel?:
    ((payload: ChartOrderLineCancelPayload) => void | Promise<void>) | undefined;
  /** 当前市场成交标记（中立 shape）；缺省时不开 marks 通道。 */
  readonly onRequestTradeMarkers?:
    ((from: number, to: number) => Promise<readonly ChartTradeMarker[]>) | undefined;
  readonly tradeMarkersVersion?: string | number | undefined;
  readonly onQuickOrderPoint?: ((point: ChartQuickOrderPoint) => void) | undefined;
  readonly quickOrderPlusEnabled?: boolean | undefined;
  readonly quickOrderSettingsTitle?: string | undefined;
  readonly onQuickOrderSettingsOpen?: ((anchor: ChartToolbarAnchor) => void) | undefined;
  readonly horizontalLineRequest?: ChartHorizontalLineRequest | null | undefined;
  readonly onHorizontalLineRequestHandled?: ((id: number) => void) | undefined;
}

export function useTradingViewWidget(args: UseTradingViewWidgetArgs): { ready: boolean } {
  const {
    container,
    ticker,
    symbolResolver,
    theme,
    candleColors,
    lang,
    onChromeChange,
    positionLine,
    orderLines,
    onOrderLineMove,
    onOrderLineCancel,
    onRequestTradeMarkers,
    tradeMarkersVersion,
    onQuickOrderPoint,
    quickOrderPlusEnabled = false,
    quickOrderSettingsTitle = "Quick Order settings",
    onQuickOrderSettingsOpen,
    horizontalLineRequest,
    onHorizontalLineRequestHandled,
  } = args;
  // 价格轴小数位：单一事实源是壳的 resolver（不另开 prop 造第二个来源）。它由实时 mark/mid
  // 价的量级派生，故**同一符号内也会变**——resolver 契约即纯查表，可在 render 期调用。
  const priceDecimals = symbolResolver(ticker)?.priceDecimals;
  const [ready, setReady] = useState(false);
  // 首载 bar 就绪门（SIGLA-82）：onChartReady ≠ 数据已加载。主序列还没有任何 bar 时
  // createPositionLine/createOrderLine 会抛 "Value is null"（vendor 取 bars().last() 定锚点），
  // 叠加层必须等 dataReady。切币路径的同款窗口由 pendingTickerRef 守卫，这里只管首载/重建。
  // 状态存「bar 已就绪的 widget 实例」而非布尔：切语言重建换实例后与 widgetRef 比对自动失效，
  // 无需在构造 effect 里同步 reset（那是 set-state-in-effect 反模式）。
  const [barsReadyWidget, setBarsReadyWidget] = useState<IChartingLibraryWidget | null>(null);
  // 就地切币的世代号：TV 报新 symbol 数据已加载后 +1，驱动叠加层 /
  // 成交标记按当前 props 重放。
  const [symbolEpoch, setSymbolEpoch] = useState(0);
  // widget 实例世代号：每有一个新实例 onChartReady 就 +1。切语言重建时 `ready` 不回落
  // （切币期间不出 loading 遮罩的代价），故「换实例后要重装的东西」只能认这个号。
  const [readyEpoch, setReadyEpoch] = useState(0);
  const chromeChangeRef = useRef(onChromeChange);
  const widgetRef = useRef<IChartingLibraryWidget | null>(null);
  const registryRef = useRef(createOverlayRegistry());
  // 构造 widget / datafeed 时读「最新」符号输入：两者都不该进构造 effect 的 deps
  // （进了就等于切币重建）。同步写在最靠前的 layout effect，保证构造 effect 读到当前值。
  const tickerRef = useRef(ticker);
  const symbolResolverRef = useRef(symbolResolver);
  const themeRef = useRef(theme);
  const candleColorsRef = useRef(candleColors);
  // 已喂给 TV 的 ticker / 主题 / 蜡烛色 / 小数位；用来区分「构造期就是这个值」与「真的变了」。
  const appliedTickerRef = useRef(ticker);
  const appliedThemeRef = useRef(theme);
  const appliedCandleColorsRef = useRef(candleColors);
  const appliedPriceDecimalsRef = useRef(priceDecimals);
  // setSymbol 的 data-loaded callback 到达前不能创建 overlay：vendor 此时尚无
  // 可用 bar index，createOrderLine/createPositionLine 会抛 "Value is null"。
  const pendingTickerRef = useRef<string | null>(null);
  // removeAllShapes → applyLineToolsState 是一个异步恢复窗口；期间 vendor 若触发 autosave，
  // 不能让中间空态覆盖 localStorage 里刚读出的用户画线。
  const drawingsRestoreEpochRef = useRef(0);
  const drawingsRestorePendingRef = useRef(false);
  // getMarks 从 ref 读取最新查询入口与身份；版本变化触发窗口重读（不破 ADR-0014）。
  const requestTradeMarkersRef = useRef(onRequestTradeMarkers);
  const tradeMarkersVersionRef = useRef(tradeMarkersVersion);
  const quickOrderPointRef = useRef(onQuickOrderPoint);
  const quickOrderPlusEnabledRef = useRef(quickOrderPlusEnabled);
  const quickOrderSettingsTitleRef = useRef(quickOrderSettingsTitle);
  const quickOrderSettingsOpenRef = useRef(onQuickOrderSettingsOpen);
  const horizontalLineHandledRef = useRef(onHorizontalLineRequestHandled);
  const quickOrderBridgeRef = useRef<QuickOrderChartBridge | null>(null);
  const lastHorizontalLineRequestIdRef = useRef<number | null>(null);
  const hasQuickOrderSettings = onQuickOrderSettingsOpen !== undefined;

  // ⚠️ 必须排在构造 effect 之前：同一 commit 里 layout effect 按声明序执行，
  // 这样「lang 与 ticker/主题 同 render 变」时构造 effect 也能读到最新值。
  useLayoutEffect(() => {
    requestTradeMarkersRef.current = onRequestTradeMarkers;
    tradeMarkersVersionRef.current = tradeMarkersVersion;
    chromeChangeRef.current = onChromeChange;
    tickerRef.current = ticker;
    symbolResolverRef.current = symbolResolver;
    themeRef.current = theme;
    candleColorsRef.current = candleColors;
  });

  useLayoutEffect(() => {
    if (!container) return;

    // registry 是 useRef 持有的稳定对象（.current 从不重赋）；cleanup 用本地引用避免
    // react-hooks/exhaustive-deps 对 ref.current 的告警。
    const registry = registryRef.current;
    const initialTicker = tickerRef.current;
    const initialTheme = themeRef.current;
    const initialCandleColors = candleColorsRef.current;
    const savedLayout = loadChartLayout();
    appliedTickerRef.current = initialTicker;
    appliedThemeRef.current = initialTheme;
    appliedCandleColorsRef.current = initialCandleColors;
    const datafeed = createCandleDatafeed({
      symbolResolver: (t) => symbolResolverRef.current(t),
      marksProvider: async (requestedTicker, from, to, resolution) => {
        const version = tradeMarkersVersionRef.current;
        const provider = requestTradeMarkersRef.current;
        const isCurrentRequest = () =>
          version === tradeMarkersVersionRef.current &&
          requestedTicker === tickerRef.current &&
          widgetRef.current === w &&
          w.activeChart().resolution() === resolution;
        try {
          if (requestedTicker !== tickerRef.current || !provider) return [];
          const markers = await provider(from, to);
          return isCurrentRequest() ? toTradeMarks(markers, resolution) : [];
        } finally {
          if (widgetRef.current === w && !isCurrentRequest()) {
            // vendor 连空回调也合并 loadedRange。等本次 callback 完成后再清掉过期窗口，
            // 成功、reject、abort 都适用；合法并发窗口各自保留。
            setTimeout(() => {
              if (widgetRef.current !== w) return;
              w.activeChart().clearMarks();
              w.activeChart().refreshMarks();
            }, 0);
          }
        }
      },
    });
    const w: IChartingLibraryWidget = new widget({
      container,
      datafeed,
      library_path: LIBRARY_PATH,
      symbol: initialTicker,
      interval: DEFAULT_INTERVAL,
      auto_save_delay: 1,
      favorites: { intervals: FAVORITE_INTERVALS },
      time_frames: TIME_FRAMES,
      autosize: true,
      locale: langToTvLocale(lang),
      theme: initialTheme,
      disabled_features: DISABLED_FEATURES,
      enabled_features: ENABLED_FEATURES,
      overrides: buildOverrides(initialTheme, initialCandleColors),
      studies_overrides: buildVolumeStudiesOverrides(initialTheme, initialCandleColors),
      custom_formatters: {
        ...CUSTOM_FORMATTERS,
        priceFormatterFactory: (symbolInfo, minTick = "default") => {
          const factory = CUSTOM_FORMATTERS.priceFormatterFactory;
          const fallback = factory?.(symbolInfo, minTick) ?? null;
          const symbolTicker = symbolInfo?.ticker ?? symbolInfo?.name;
          if (!fallback || minTick !== "default" || !symbolTicker) return fallback;
          // 订单线只传初始 symbolInfo；行情到达后精度变化，已建 formatter 也必须读当前 resolver。
          return {
            format: (price, signPositive) => {
              const current = symbolResolverRef.current(symbolTicker);
              const live = current
                ? factory?.(symbolInfo, `${toPriceScale(current.priceDecimals)},1,false`)
                : fallback;
              return (live ?? fallback).format(price, signPositive);
            },
          };
        },
      },
      // 价格轴之外（指标 / 成交量读数）的小数点跟数字格式档（ADR-0168）；vendor 只开放 decimal_sign。
      numeric_formatting: { decimal_sign: numberSeparators().decimal },
      custom_css_url: CUSTOM_CSS_URL,
      loading_screen: buildLoadingScreen(initialTheme),
      // ⚠️ 构造期选项：`saved_data` 里存了时区时 vendor 以布局为准（用户在 Settings 里改过的
      // 时区要能存活，故这里不强行 setTimezone 盖掉）。首次无布局 / 布局存下来之后皆为本地时区。
      timezone: getBrowserTimezone(),
      fullscreen: false,
      debug: false,
      ...(savedLayout === undefined ? {} : { saved_data: savedLayout }),
    });

    let removed = false;
    let disposeChrome: (() => void) | null = null;
    let disposeSymbolChanged: (() => void) | null = null;
    let disposeAutoSave: (() => void) | null = null;

    // 符号解析后先删掉旧币 overlay；新币 overlay 要等 setSymbol 的 data-loaded
    // callback 才重放，否则 vendor 尚无 bar index 时创建线会崩页。
    const handleSymbolChanged = (): void => {
      removeOverlays(registry);
    };

    w.onChartReady(() => {
      if (removed) return;
      widgetRef.current = w;
      disposeChrome = observeChartChrome(container, (state) => chromeChangeRef.current?.(state));

      const chart = w.activeChart();
      chart.onSymbolChanged().subscribe(null, handleSymbolChanged);
      disposeSymbolChanged = () => {
        chart.onSymbolChanged().unsubscribe(null, handleSymbolChanged);
      };

      const handleAutoSaveNeeded = (): void => {
        if (!canPersistChartState(pendingTickerRef, drawingsRestorePendingRef)) return;
        persistChartState(w, appliedTickerRef.current);
      };
      w.subscribe("onAutoSaveNeeded", handleAutoSaveNeeded);
      disposeAutoSave = () => {
        w.unsubscribe("onAutoSaveNeeded", handleAutoSaveNeeded);
      };

      if (savedLayout === undefined) {
        // 已加载则同步回调，否则数据到齐时回调——叠加层只在这之后应用。
        chart.dataReady(() => {
          if (removed) return;
          setBarsReadyWidget(w);
          startDrawingsRestore(
            chart,
            initialTicker,
            drawingsRestoreEpochRef,
            drawingsRestorePendingRef,
          );
        });
      } else {
        // saved_data 优先级高于构造期 overrides（TV 官方 precedence），布局里存的是上次落盘时的
        // 主题色 / 涨跌色 / 精度；恢复后按当前输入重放，避免旧 minTick 压掉新符号精度。
        const restoredPriceDecimals = symbolResolverRef.current(initialTicker)?.priceDecimals;
        w.applyOverrides({
          ...buildOverrides(initialTheme, initialCandleColors),
          ...(restoredPriceDecimals === undefined
            ? {}
            : buildMinTickOverride(restoredPriceDecimals)),
        });
        appliedPriceDecimalsRef.current = restoredPriceDecimals;
        // 布局里的 Volume 带着上次落盘时的量柱色，构造期 studies_overrides 只管新建的，同样得重放。
        applyVolumeColors(w, initialTheme, initialCandleColors);
        // saved_data 内含上次保存时的 symbol；路由 ticker 才是当前真相源。
        // 构造完成后立刻就地切回路由 ticker，同时保留 layout 中的周期与指标。
        pendingTickerRef.current = initialTicker;
        chart.removeAllShapes();
        let initialSymbolSettled = false;
        const settleInitialSymbol = (): void => {
          if (initialSymbolSettled || removed) return;
          if (widgetRef.current !== w || pendingTickerRef.current !== initialTicker) return;
          initialSymbolSettled = true;
          pendingTickerRef.current = null;
          setBarsReadyWidget(w);
          startDrawingsRestore(
            chart,
            initialTicker,
            drawingsRestoreEpochRef,
            drawingsRestorePendingRef,
          );
        };
        chart.setSymbol(initialTicker, settleInitialSymbol);
        // ⚠️ 兜底：saved layout 的 symbol 常常就等于路由 ticker（同币重载），vendor 可能
        // 因此不回调 setSymbol。只认那一条回调就等于 pendingTickerRef 永不清零 ——
        // 整场会话零叠加层且无任何报错。两条路先到先得，settle 自身幂等。
        chart.dataReady(settleInitialSymbol);
      }

      // bridge 恒装：它的开关只能是运行时的 `setPlusEnabled`，不能是「装不装」——
      // 后者进构造 deps 就等于 perp→spot 切 kind 重建图表（ADR-0085 D7）。
      quickOrderBridgeRef.current = installQuickOrderChartBridge(
        w,
        quickOrderPlusEnabledRef.current,
        (point) => {
          quickOrderPointRef.current?.(point);
        },
      );
      setReady(true);
      setReadyEpoch((epoch) => epoch + 1);
    });

    return () => {
      removed = true;
      disposeChrome?.();
      widgetRef.current = null;
      quickOrderBridgeRef.current?.dispose();
      quickOrderBridgeRef.current = null;
      try {
        disposeAutoSave?.();
      } catch (e) {
        console.warn("[tradingview] onAutoSaveNeeded unsubscribe failed", e);
      }
      try {
        disposeSymbolChanged?.();
      } catch (e) {
        console.warn("[tradingview] onSymbolChanged unsubscribe failed", e);
      }

      let removeTimeout: ReturnType<typeof setTimeout> | undefined;
      let widgetRemoved = false;
      const removeWidget = (): void => {
        if (widgetRemoved) return;
        widgetRemoved = true;
        if (removeTimeout !== undefined) clearTimeout(removeTimeout);
        try {
          w.remove();
        } catch (e) {
          console.warn("[tradingview] widget.remove() failed", e);
        }
      };
      if (canPersistChartState(pendingTickerRef, drawingsRestorePendingRef)) {
        // save 是 callback API：给最终 layout 一次落盘机会，同时用超时保证 vendor
        // 不回调时 iframe 仍会释放。两条路径共用幂等 remove，避免重复销毁。
        removeTimeout = setTimeout(removeWidget, FINAL_LAYOUT_SAVE_TIMEOUT_MS);
        persistChartState(w, appliedTickerRef.current, removeWidget);
      } else {
        removeWidget();
      }
      resetOverlayRegistry(registry);
    };
    // ticker / symbolResolver / theme / candleColors 刻意不进 deps —— 全部走下面的就地
    // effect，不重建（ADR-0085 D1）。**lang 是唯一保留的重建轴**：TV `locale` 只能构造期给。
    // 快捷下单的两个能力位同样不在 deps 里：它们随 kind 变（只有 perp 传），进 deps 就是
    // perp↔spot 切 kind 重建图表（ADR-0085 D7）。
  }, [container, lang]);

  // 快捷下单设置齿轮：随「当前 kind 是否提供该能力」动态装 / 卸。认 readyEpoch 而非
  // `ready`——切语言重建后 `ready` 不回落，只有世代号能告诉我们「按钮跟着旧实例没了」。
  useEffect(() => {
    if (readyEpoch === 0 || !container || !hasQuickOrderSettings) return;
    const w = widgetRef.current;
    if (!w) return;

    let disposed = false;
    let disposeButton: (() => void) | null = null;
    w.headerReady()
      .then(() => {
        if (disposed) return;
        disposeButton = installQuickOrderSettingsButton(
          w,
          container,
          quickOrderSettingsTitleRef.current,
          (anchor) => {
            quickOrderSettingsOpenRef.current?.(anchor);
          },
        );
      })
      .catch((e: unknown) => {
        console.warn("[tradingview] quick order settings button failed", e);
      });

    return () => {
      disposed = true;
      disposeButton?.();
    };
  }, [readyEpoch, container, hasQuickOrderSettings]);

  // 切币：就地换符号。TV 保留当前周期 / 画线 / 指标 / 缩放，`ready` 不回落故不出 loading 遮罩。
  useEffect(() => {
    if (!ready) return;
    if (appliedTickerRef.current === ticker) return;
    const w = widgetRef.current;
    if (!w) return;
    // 连续切币时图上可能正处于「旧图已清空、新图未恢复」窗口；这时不能拿空态
    // 覆盖中间 ticker 已持久化的画线。
    if (canPersistChartState(pendingTickerRef, drawingsRestorePendingRef)) {
      persistChartState(w, appliedTickerRef.current);
    }
    appliedTickerRef.current = ticker;
    pendingTickerRef.current = ticker;
    w.activeChart().removeAllShapes();
    w.activeChart().setSymbol(ticker, () => {
      // 连续切币时旧请求的 callback 可能迟到，不得把旧币 overlay 重放到新币。
      if (widgetRef.current !== w || pendingTickerRef.current !== ticker) return;
      pendingTickerRef.current = null;
      removeOverlays(registryRef.current);
      startDrawingsRestore(
        w.activeChart(),
        ticker,
        drawingsRestoreEpochRef,
        drawingsRestorePendingRef,
      );
      setSymbolEpoch((epoch) => epoch + 1);
    });
  }, [ready, ticker]);

  // 主题 / 涨跌配色档：就地生效。⚠️ `changeTheme` 会把已施加的 override 冲回主题默认值，
  // 故**等它 resolve 之后**必须把我们自己的 override 整套重放——不只是蜡烛涨跌色，
  // 还有下面那条 minTick（漏了它就是「切个主题价格轴小数位自己退回构造期的值」）。
  useEffect(() => {
    if (!ready) return;
    const w = widgetRef.current;
    if (!w) return;
    const themeChanged = appliedThemeRef.current !== theme;
    // 引用比较即可：壳侧 useCandleColors 走 useShallow，仅值变才换引用。
    const candleColorsChanged = appliedCandleColorsRef.current !== candleColors;
    if (!themeChanged && !candleColorsChanged) return;
    appliedThemeRef.current = theme;
    appliedCandleColorsRef.current = candleColors;

    if (!themeChanged) {
      w.applyOverrides(buildOverrides(theme, candleColors));
      applyVolumeColors(w, theme, candleColors);
      return;
    }
    // disableUndo：主题真相源是 app，不该进 TV 的 undo 栈——否则图上一次 Ctrl+Z 就和 app 脱钩。
    let cancelled = false;
    w.changeTheme(theme, { disableUndo: true })
      .then(() => {
        // 连打两下主题 / 期间因切语言重建了 widget —— 迟到的这次重放一律作废。
        if (cancelled) return;
        const current = widgetRef.current;
        if (!current) return;
        const applied = appliedPriceDecimalsRef.current;
        current.applyOverrides({
          ...buildOverrides(theme, candleColors),
          ...(applied === undefined ? {} : buildMinTickOverride(applied)),
        });
        applyVolumeColors(current, theme, candleColors);
      })
      .catch((e: unknown) => {
        console.warn("[tradingview] changeTheme failed", e);
      });
    return () => {
      cancelled = true;
    };
  }, [ready, theme, candleColors]);

  // 价格轴小数位：就地更新。切币时 `resolveSymbol` 会带新的 `pricescale`，但同一符号内
  // mark/mid 价跨量级不重跑 resolveSymbol —— 那正是「用户什么都没做图表自己闪一下」的旧 bug。
  // minTick override 是 chart 级且跨 setSymbol 存活，故这里对任何来源的小数位变化都要跟。
  useEffect(() => {
    if (!ready || priceDecimals === undefined) return;
    if (appliedPriceDecimalsRef.current === priceDecimals) return;
    const w = widgetRef.current;
    if (!w) return;
    appliedPriceDecimalsRef.current = priceDecimals;
    w.applyOverrides(buildMinTickOverride(priceDecimals));
  }, [ready, priceDecimals]);

  useEffect(() => {
    quickOrderPointRef.current = onQuickOrderPoint;
  }, [onQuickOrderPoint]);

  useEffect(() => {
    quickOrderPlusEnabledRef.current = quickOrderPlusEnabled;
    if (!ready) return;
    quickOrderBridgeRef.current?.setPlusEnabled(quickOrderPlusEnabled);
  }, [ready, quickOrderPlusEnabled]);

  useEffect(() => {
    quickOrderSettingsTitleRef.current = quickOrderSettingsTitle;
    quickOrderSettingsOpenRef.current = onQuickOrderSettingsOpen;
  }, [quickOrderSettingsTitle, onQuickOrderSettingsOpen]);

  useEffect(() => {
    horizontalLineHandledRef.current = onHorizontalLineRequestHandled;
  }, [onHorizontalLineRequestHandled]);

  useEffect(() => {
    if (!ready || !horizontalLineRequest) return;
    if (lastHorizontalLineRequestIdRef.current === horizontalLineRequest.id) return;
    lastHorizontalLineRequestIdRef.current = horizontalLineRequest.id;

    const currentWidget = widgetRef.current;
    if (currentWidget) drawHorizontalLine(currentWidget, horizontalLineRequest);
    horizontalLineHandledRef.current?.(horizontalLineRequest.id);
  }, [ready, horizontalLineRequest]);

  // 叠加层（持仓/强平/挂单/TP-SL）随 props 增删改（chart ready **且 bar 已加载**后；
  // 命令式同步外部 vendor）。symbolEpoch 进 deps：就地切币清空后按当前 props 重放。
  useEffect(() => {
    if (!ready || pendingTickerRef.current !== null) return;
    const w = widgetRef.current;
    // barsReadyWidget 必须是**当前**实例：重建后旧实例的就绪不作数（新实例 bar 从零加载）。
    if (!w || barsReadyWidget !== w) return;
    applyOverlays(w.activeChart(), registryRef.current, {
      positionLine: positionLine ?? null,
      orderLines: orderLines ?? [],
      onOrderLineMove,
      onOrderLineCancel,
    });
  }, [
    ready,
    barsReadyWidget,
    symbolEpoch,
    positionLine,
    orderLines,
    onOrderLineMove,
    onOrderLineCancel,
  ]);

  // 成交标记：更新 ref 后让 TV 按可见范围重读（marks 走 datafeed getMarks 通道）。
  // refreshMarks 只把重读结果并入已画标记、不删旧的，故先 clearMarks——否则列表变少/清空
  // （「Show Buys and Sells on Chart」关闭、SIGLA-1035）时旧标记残留到 reload。
  useEffect(() => {
    if (!ready) return;
    const chart = widgetRef.current?.activeChart();
    chart?.clearMarks();
    chart?.refreshMarks();
  }, [ready, symbolEpoch, readyEpoch, tradeMarkersVersion]);

  return { ready };
}

export type { ResolutionString };
