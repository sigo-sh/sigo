/* eslint-disable max-lines -- 生命周期回归共用同一套有状态 TradingView vendor 替身。 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  ChartingLibraryWidgetOptions,
  EntityId,
  LibrarySymbolInfo,
  LineToolsAndGroupsState,
  ResolutionString,
} from "@sigla/charting-library";
import type { CandleChartSymbol, CandleLibrarySymbolInfo } from "@sigla/charting-library/datafeed";

import { saveChartDrawings, saveChartLayout } from "../persistence/chartStateStorage";
import { TradingViewKlineWidget } from "../TradingViewKlineWidget";
import type { ChartOrderLine, ChartPositionLine } from "../types";

type SaveCallbackMode = "sync" | "deferred" | "dropped";

const widgetState = vi.hoisted(() => ({
  construct: vi.fn(),
  timezone: vi.fn(),
  remove: vi.fn(),
  unsubscribe: vi.fn(),
  setSymbol: vi.fn(),
  changeTheme: vi.fn(),
  applyOverrides: vi.fn(),
  applyStudiesOverrides: vi.fn(),
  applyStudyOverrides: vi.fn<(id: string, overrides: object) => void>(),
  studies: [
    { id: "volume-study", name: "Volume" },
    { id: "rsi-study", name: "Relative Strength Index" },
  ] as Array<{ id: string; name: string }>,
  createPositionLine: vi.fn(),
  createOrderLine: vi.fn(),
  createShape: vi.fn(),
  createButton: vi.fn(),
  removeLine: vi.fn(),
  refreshMarks: vi.fn(),
  clearMarks: vi.fn(),
  removeAllShapes: vi.fn(),
  applyLineToolsState: vi.fn<(_state: LineToolsAndGroupsState) => Promise<void>>(),
  applyLineToolsStatePromise: Promise.resolve(),
  save: vi.fn(),
  saveCallbackMode: "sync" as SaveCallbackMode,
  layoutState: { charts: [{ interval: "15", studies: ["Volume", "RSI"] }] } as object,
  constructorOptions: null as ChartingLibraryWidgetOptions | null,
  autoSaveHandler: null as (() => void) | null,
  lineToolsState: { sources: null, groups: new Map() } as LineToolsAndGroupsState,
  symbolChangedHandlers: [] as Array<() => void>,
  resolution: "15",
  symbolLoadedCallbacks: [] as Array<() => void>,
  symbolSwitchPending: false,
  // 首载 bar 就绪（SIGLA-82）：默认 true = dataReady 同步回调（多数用例只关心后续行为）；
  // 置 false 可模拟「chart ready 但 bar 未到」窗口，再手动 flush dataReadyCallbacks。
  dataLoaded: true,
  dataReadyCallbacks: [] as Array<() => void>,
  // 我方注入的 drawing（快捷下单辅助线）在 vendor 侧 isSavingEnabled() === false。
  unsavableEntityIds: new Set<string>(),
}));

type ChartEventHandlersKey = "symbolChangedHandlers";

function createChartEventSubscription(handlersKey: ChartEventHandlersKey) {
  return {
    subscribe: (_obj: unknown, handler: () => void) => {
      widgetState[handlersKey] = [...widgetState[handlersKey], handler];
    },
    unsubscribe: (_obj: unknown, handler: () => void) => {
      widgetState[handlersKey] = widgetState[handlersKey].filter((current) => current !== handler);
    },
  };
}

/** 链式 line adapter 替身：未显式实现的 setter 一律返回自身。 */
function createFakeLine(): unknown {
  const target = {
    remove: () => {
      widgetState.removeLine();
    },
    getPrice: () => 0,
  };
  const proxy: unknown = new Proxy(target, {
    get(t, prop) {
      if (prop in t) return Reflect.get(t, prop);
      return () => proxy;
    },
  });
  return proxy;
}

vi.mock("@sigla/charting-library", async (importOriginal) => ({
  ...(await importOriginal()),
  widget: class FakeWidget {
    readonly container: HTMLElement;
    readonly chart = {
      resolution: () => widgetState.resolution,
      crossHairMoved: () => ({
        subscribe: vi.fn(),
        unsubscribe: vi.fn(),
      }),
      onSymbolChanged: () => createChartEventSubscription("symbolChangedHandlers"),
      setSymbol: (symbol: string, callback?: () => void) => {
        widgetState.symbolSwitchPending = true;
        if (callback) widgetState.symbolLoadedCallbacks.push(callback);
        widgetState.setSymbol(symbol);
      },
      createPositionLine: () => {
        widgetState.createPositionLine();
        return createFakeLine();
      },
      createOrderLine: () => {
        if (widgetState.symbolSwitchPending) throw new Error("Value is null");
        widgetState.createOrderLine();
        return createFakeLine();
      },
      createShape: () => {
        widgetState.createShape();
        return "quick-order-shape" as EntityId;
      },
      executeActionById: vi.fn(),
      refreshMarks: () => {
        widgetState.refreshMarks();
      },
      clearMarks: () => {
        widgetState.clearMarks();
      },
      dataReady: (callback?: () => void) => {
        if (widgetState.dataLoaded) {
          callback?.();
          return true;
        }
        if (callback) widgetState.dataReadyCallbacks.push(callback);
        return false;
      },
      getLineToolsState: (): LineToolsAndGroupsState => widgetState.lineToolsState,
      getShapeById: (entityId: string) => ({
        isSavingEnabled: () => !widgetState.unsavableEntityIds.has(entityId),
      }),
      removeEntity: () => widgetState.removeLine(),
      applyLineToolsState: (state: LineToolsAndGroupsState) => {
        widgetState.applyLineToolsState(state);
        return widgetState.applyLineToolsStatePromise;
      },
      removeAllShapes: () => widgetState.removeAllShapes(),
      getAllStudies: () => widgetState.studies,
      getStudyById: (entityId: string) => ({
        applyOverrides: (overrides: object) => {
          widgetState.applyStudyOverrides(entityId, overrides);
        },
      }),
    };

    constructor(options: ChartingLibraryWidgetOptions) {
      const container =
        typeof options.container === "string"
          ? document.getElementById(options.container)
          : options.container;
      if (!container) throw new Error("期望 TradingView 容器存在");
      this.container = container;
      widgetState.constructorOptions = options;
      widgetState.construct(options.symbol);
      widgetState.timezone(options.timezone);
    }

    activeChart() {
      return this.chart;
    }

    changeTheme(theme: string, options?: object) {
      widgetState.changeTheme(theme, options);
      return Promise.resolve();
    }

    applyOverrides(overrides: object) {
      widgetState.applyOverrides(overrides);
    }

    applyStudiesOverrides(overrides: object) {
      widgetState.applyStudiesOverrides(overrides);
    }

    createButton() {
      widgetState.createButton();
      return document.createElement("button");
    }

    headerReady() {
      return Promise.resolve();
    }

    onChartReady(callback: () => void) {
      callback();
    }

    save(callback: (state: object) => void, options?: object) {
      widgetState.save(options);
      if (widgetState.saveCallbackMode === "dropped") return;
      if (widgetState.saveCallbackMode === "sync") {
        callback(widgetState.layoutState);
        return;
      }
      queueMicrotask(() => {
        // 模拟 vendor iframe 被 remove 后不再交付已排队的 save callback。
        if (!widgetState.remove.mock.calls.length) callback(widgetState.layoutState);
      });
    }

    subscribe(event: string, callback: () => void) {
      if (event === "onAutoSaveNeeded") widgetState.autoSaveHandler = callback;
      return undefined;
    }

    unsubscribe(event: string) {
      if (event === "onAutoSaveNeeded") widgetState.autoSaveHandler = null;
      widgetState.unsubscribe();
      if (!this.container.isConnected) {
        throw new TypeError("Cannot read properties of null (reading 'doWhenApiIsReady')");
      }
    }

    remove() {
      widgetState.remove();
    }
  },
}));

const SPEC: CandleChartSymbol = {
  displayName: "ETH",
  symbol: "ETH",
  priceDecimals: 2,
  // datafeed 在本测试里不被驱动（TV 是替身），feed 只需占位。
  feed: {} as CandleChartSymbol["feed"],
};

const POSITION_LINE: ChartPositionLine = {
  price: "1650",
  qty: "1",
  pnlText: "PNL $1",
  tone: "long",
  pnlTone: "profit",
};

const BTC_ORDER_LINE: ChartOrderLine = {
  id: "btc-order",
  price: "64000",
  qty: "1",
  label: "Limit 64,000",
  tone: "buy",
  editable: true,
  cancellable: true,
};

function createDrawings(ticker: string, id: string): LineToolsAndGroupsState {
  const entityId = id as EntityId;
  return {
    symbol: ticker,
    sources: new Map([
      [
        entityId,
        {
          id: entityId,
          ownerSource: "main-series",
          symbol: ticker,
          state: { points: [{ price: 64_000 }] },
        },
      ],
    ]),
    groups: new Map(),
  };
}

describe("useTradingViewWidget lifecycle", () => {
  const originalTimezone = process.env["TZ"];
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;

  function mount(node: React.ReactNode): void {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => {
      root?.render(node);
    });
  }

  afterEach(() => {
    vi.useRealTimers();
    if (root) {
      act(() => root?.unmount());
    }
    host?.remove();
    root = null;
    host = null;
    widgetState.symbolChangedHandlers = [];
    widgetState.symbolLoadedCallbacks = [];
    widgetState.symbolSwitchPending = false;
    widgetState.dataLoaded = true;
    widgetState.dataReadyCallbacks = [];
    if (originalTimezone === undefined) delete process.env["TZ"];
    else process.env["TZ"] = originalTimezone;
    widgetState.unsavableEntityIds = new Set<string>();
    widgetState.constructorOptions = null;
    widgetState.autoSaveHandler = null;
    widgetState.saveCallbackMode = "sync";
    widgetState.layoutState = { charts: [{ interval: "15", studies: ["Volume", "RSI"] }] };
    widgetState.lineToolsState = { sources: null, groups: new Map() };
    widgetState.applyLineToolsStatePromise = Promise.resolve();
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  it("unmount 时应在图表容器脱离 DOM 前清理 TradingView 订阅", () => {
    process.env["TZ"] = "Asia/Shanghai";
    mount(
      <TradingViewKlineWidget
        ticker="perp:ETH"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
        onQuickOrderPoint={vi.fn()}
      />,
    );

    expect(widgetState.timezone).toHaveBeenCalledExactlyOnceWith("Asia/Shanghai");
    expect(() => {
      act(() => root?.unmount());
    }).not.toThrow();
    root = null;

    // Quick Order bridge 与 onAutoSaveNeeded 两条 widget 订阅都在 DOM 脱离前清理。
    expect(widgetState.unsubscribe).toHaveBeenCalledTimes(2);
    expect(widgetState.remove).toHaveBeenCalledOnce();
  });

  it("构造期显示时区跟随浏览器本地时区（SIGLA-228）", () => {
    const spy = vi
      .spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
      .mockReturnValue({ timeZone: "Asia/Shanghai" } as Intl.ResolvedDateTimeFormatOptions);

    mount(
      <TradingViewKlineWidget
        ticker="perp:ETH"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
      />,
    );

    expect(widgetState.constructorOptions?.timezone).toBe("Asia/Shanghai");
    spy.mockRestore();
  });

  it("构造期向原生图表注入统一价格千分位 formatter（SIGLA-229）", () => {
    mount(
      <TradingViewKlineWidget
        ticker="perp:ETH"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
      />,
    );

    const factory = widgetState.constructorOptions?.custom_formatters?.priceFormatterFactory;
    expect(factory?.(null, "10,1,false")?.format(1910.1)).toBe("1,910.1");
  });

  it("web 已建订单 formatter 随网格更新仍按每个值自身量级展示", () => {
    const spec: CandleChartSymbol = { ...SPEC, marketKind: "perp" };
    mount(
      <TradingViewKlineWidget
        ticker="perp:ETH"
        symbolResolver={() => spec}
        theme="dark"
        lang="en"
      />,
    );
    const factory = widgetState.constructorOptions?.custom_formatters?.priceFormatterFactory;
    const info = {
      ticker: "perp:ETH",
      pricescale: 100,
      marketKind: "perp",
    } as CandleLibrarySymbolInfo;
    const formatter = factory?.(info, "default");
    expect(formatter?.format(-25.5)).toBe("-25.500");
    act(() =>
      root?.render(
        <TradingViewKlineWidget
          ticker="perp:ETH"
          symbolResolver={() => ({ ...spec, priceDecimals: 1 })}
          theme="dark"
          lang="en"
        />,
      ),
    );
    expect(formatter?.format(-25.5)).toBe("-25.500");
    expect(factory?.(info, "10,1,false")?.format(0)).toBe("0.000000");
    expect(widgetState.construct).toHaveBeenCalledOnce();
  });

  it("spot 首帧 8 位后变 4 位：已建订单 formatter 跟随 resolver，切币不串精度也不重建", () => {
    const spotTicker = "spot:PURR/USDC";
    mount(
      <TradingViewKlineWidget
        ticker={spotTicker}
        symbolResolver={() => ({ ...SPEC, priceDecimals: 8 })}
        theme="dark"
        lang="en"
      />,
    );
    const factory = widgetState.constructorOptions?.custom_formatters?.priceFormatterFactory;
    const initialInfo = { ticker: spotTicker, pricescale: 100000000 } as LibrarySymbolInfo;
    const formatter = factory?.(initialInfo, "default");
    expect(formatter?.format(2.5)).toBe("2.50000000");

    act(() =>
      root?.render(
        <TradingViewKlineWidget
          ticker={spotTicker}
          symbolResolver={(ticker) =>
            ticker === spotTicker ? { ...SPEC, priceDecimals: 4 } : null
          }
          theme="dark"
          lang="en"
        />,
      ),
    );
    expect(formatter?.format(2.5)).toBe("2.5000");
    expect(factory?.(initialInfo, "default")?.format(2.5)).toBe("2.5000");

    act(() =>
      root?.render(
        <TradingViewKlineWidget
          ticker={spotTicker}
          symbolResolver={(ticker) =>
            ticker === spotTicker ? { ...SPEC, priceDecimals: 3 } : null
          }
          theme="dark"
          lang="en"
        />,
      ),
    );
    expect(formatter?.format(2.5)).toBe("2.500");
    expect(
      factory?.(
        { name: spotTicker, pricescale: 100000000 } as LibrarySymbolInfo,
        "default",
      )?.format(2.5),
    ).toBe("2.500");
    expect(factory?.(initialInfo, "100,1,false")?.format(2.5)).toBe("2.50");
    expect(factory?.(initialInfo, "100,1,true")).toBeNull();
    expect(factory?.({ ...initialInfo, fractional: true }, "default")).toBeNull();

    act(() =>
      root?.render(
        <TradingViewKlineWidget
          ticker="perp:ETH"
          symbolResolver={(ticker) =>
            ticker === "perp:ETH" ? { ...SPEC, priceDecimals: 1 } : null
          }
          theme="dark"
          lang="en"
        />,
      ),
    );
    const ethInfo = { ticker: "perp:ETH", pricescale: 10000 } as LibrarySymbolInfo;
    expect(factory?.(ethInfo, "default")?.format(1910.1)).toBe("1,910.1");
    expect(formatter?.format(2.5)).toBe("2.50000000");
    expect(widgetState.construct).toHaveBeenCalledOnce();
    expect(widgetState.remove).not.toHaveBeenCalled();
    expect(widgetState.setSymbol).toHaveBeenCalledExactlyOnceWith("perp:ETH");
  });

  it("构造期注入官方默认 chrome，且不再创建自绘 Fullscreen（SIGLA-230）", async () => {
    mount(
      <TradingViewKlineWidget
        ticker="perp:ETH"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
      />,
    );

    await act(async () => undefined);

    expect(widgetState.constructorOptions).toEqual(
      expect.objectContaining({
        favorites: { intervals: ["5", "60", "1D"] },
        time_frames: expect.arrayContaining([{ text: "6m", resolution: "120" }]),
      }),
    );
    expect(widgetState.constructorOptions?.disabled_features).toContain("header_undo_redo");
    expect(widgetState.constructorOptions?.disabled_features).not.toContain(
      "header_fullscreen_button",
    );
    expect(widgetState.createButton).not.toHaveBeenCalled();
  });

  it("浏览器时区别名映射到 TV 支持的规范时区，widget 正常构造（SIGLA-253）", () => {
    const spy = vi
      .spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
      .mockReturnValue({ timeZone: "Asia/Calcutta" } as Intl.ResolvedDateTimeFormatOptions);

    mount(
      <TradingViewKlineWidget
        ticker="perp:ETH"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
      />,
    );

    expect(widgetState.constructorOptions?.timezone).toBe("Asia/Kolkata");
    expect(widgetState.construct).toHaveBeenCalledOnce();
    spy.mockRestore();
  });

  it("切 ticker 只走 setSymbol，不重建 widget", () => {
    mount(
      <TradingViewKlineWidget
        ticker="perp:ETH"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
      />,
    );

    expect(widgetState.construct).toHaveBeenCalledOnce();
    expect(widgetState.construct).toHaveBeenCalledWith("perp:ETH");
    expect(widgetState.setSymbol).not.toHaveBeenCalled();

    act(() => {
      root?.render(
        <TradingViewKlineWidget
          ticker="perp:BTC"
          symbolResolver={() => SPEC}
          theme="dark"
          lang="en"
        />,
      );
    });

    expect(widgetState.construct).toHaveBeenCalledOnce();
    expect(widgetState.remove).not.toHaveBeenCalled();
    expect(widgetState.setSymbol).toHaveBeenCalledExactlyOnceWith("perp:BTC");
  });

  it("reload 时构造恢复全局 layout，并在当前 ticker 数据就绪后恢复该 ticker 画线", async () => {
    const layout = { charts: [{ interval: "15", studies: ["Volume", "RSI"] }] };
    const btcDrawings = createDrawings("perp:BTC", "btc-trend-line");
    saveChartLayout(layout);
    saveChartDrawings("perp:BTC", btcDrawings);

    mount(
      <TradingViewKlineWidget
        ticker="perp:BTC"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
      />,
    );

    expect(widgetState.constructorOptions).toEqual(
      expect.objectContaining({ saved_data: layout, auto_save_delay: 1 }),
    );
    expect(widgetState.setSymbol).toHaveBeenCalledExactlyOnceWith("perp:BTC");

    await act(async () => {
      widgetState.symbolSwitchPending = false;
      widgetState.symbolLoadedCallbacks[0]?.();
    });

    expect(widgetState.applyLineToolsState).toHaveBeenCalledExactlyOnceWith(btcDrawings);
  });

  it("恢复 layout 时 vendor 不回调 setSymbol 也要铺叠加层（不留死等窗口）", async () => {
    // saved layout 的 symbol 常常就等于路由 ticker（同币重载），vendor 可能因此短路
    // setSymbol callback；只认这一条回调就等于整场会话 pendingTicker 不清零、一条线都不建。
    saveChartLayout({ charts: [{ interval: "15", studies: [] }] });

    mount(
      <TradingViewKlineWidget
        ticker="perp:BTC"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
        positionLine={POSITION_LINE}
      />,
    );
    // 故意不触发 symbolLoadedCallbacks —— 只让 dataReady 这条路走。
    await act(async () => undefined);

    expect(widgetState.createPositionLine).toHaveBeenCalledOnce();
  });

  it("恢复 layout 时按当前主题重放 overrides，dark 存的布局不把 light 画布涂黑", () => {
    // TV 官方 precedence：saved_data > 构造期 overrides，布局里存的 paneProperties.background
    // 是上次落盘时的主题色；只靠构造期 theme/overrides 修不回来。
    saveChartLayout({ charts: [{ interval: "15", studies: [] }] });

    mount(
      <TradingViewKlineWidget
        ticker="perp:BTC"
        symbolResolver={() => SPEC}
        theme="light"
        candleColors={{ up: "#00ff00", down: "#ff0000" }}
        lang="en"
      />,
    );

    expect(widgetState.changeTheme).not.toHaveBeenCalled();
    expect(widgetState.applyOverrides).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        "paneProperties.background": "#ffffff",
        "mainSeriesProperties.candleStyle.upColor": "#00ff00",
      }),
    );
    // 布局里恢复出来的 Volume 带着旧量柱色：构造期 studies_overrides 管不到它，只能逐个实例重涂。
    expect(widgetState.applyStudyOverrides).toHaveBeenCalledExactlyOnceWith("volume-study", {
      "volume.color.0": "#ff0000",
      "volume.color.1": "#00ff00",
    });
  });

  it("构造期 studies_overrides 带量柱涨跌色，与蜡烛同源（跌 color.0 / 涨 color.1）", () => {
    mount(
      <TradingViewKlineWidget
        ticker="perp:BTC"
        symbolResolver={() => SPEC}
        theme="dark"
        candleColors={{ up: "#00ff00", down: "#ff0000" }}
        lang="en"
      />,
    );

    expect(widgetState.constructorOptions?.studies_overrides).toEqual({
      "volume.volume.color.0": "#ff0000",
      "volume.volume.color.1": "#00ff00",
    });
    // 新图表的 Volume 由构造期默认值直接生成，无需再逐个实例重涂。
    expect(widgetState.applyStudyOverrides).not.toHaveBeenCalled();
  });

  it("恢复 layout 时重放当前符号精度，不沿用保存的旧 minTick", () => {
    saveChartLayout({ charts: [{ interval: "15", studies: [] }] });

    mount(
      <TradingViewKlineWidget
        ticker="outcome:#102181"
        symbolResolver={() => ({ ...SPEC, priceDecimals: 5 })}
        theme="dark"
        lang="en"
      />,
    );

    expect(widgetState.applyOverrides).toHaveBeenCalledWith(
      expect.objectContaining({ "mainSeriesProperties.minTick": "100000,1,false" }),
    );
  });

  it("无 saved layout 时构造期 overrides 已生效，不额外重放", () => {
    mount(
      <TradingViewKlineWidget
        ticker="perp:BTC"
        symbolResolver={() => SPEC}
        theme="light"
        lang="en"
      />,
    );

    expect(widgetState.applyOverrides).not.toHaveBeenCalled();
  });

  it("onAutoSaveNeeded 保存全局 layout 与当前 ticker 画线", async () => {
    const btcDrawings = createDrawings("perp:BTC", "btc-trend-line");
    widgetState.lineToolsState = btcDrawings;
    mount(
      <TradingViewKlineWidget
        ticker="perp:BTC"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
      />,
    );
    await act(async () => undefined);

    act(() => {
      widgetState.autoSaveHandler?.();
    });

    expect(widgetState.save).toHaveBeenCalledExactlyOnceWith({ includeDrawings: false });
    expect(JSON.parse(window.localStorage.getItem("sigla.chart.layout.v1") ?? "null")).toEqual({
      version: 1,
      state: { charts: [{ interval: "15", studies: ["Volume", "RSI"] }] },
    });
    expect(window.localStorage.getItem("sigla.chart.drawings.v1.perp%3ABTC")).not.toBeNull();
  });

  it("save callback 延后时，unmount 仍先保存最终 layout 再 remove（SIGLA-334）", async () => {
    widgetState.saveCallbackMode = "deferred";
    widgetState.layoutState = { charts: [{ interval: "5", studies: ["Volume", "MACD"] }] };
    mount(
      <TradingViewKlineWidget
        ticker="perp:BTC"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
      />,
    );
    await act(async () => undefined);

    act(() => root?.unmount());
    root = null;
    await act(async () => undefined);

    expect(JSON.parse(window.localStorage.getItem("sigla.chart.layout.v1") ?? "null")).toEqual({
      version: 1,
      state: { charts: [{ interval: "5", studies: ["Volume", "MACD"] }] },
    });
    expect(widgetState.remove).toHaveBeenCalledOnce();
  });

  it("save callback 缺失时，unmount 由有限超时释放 widget 且不泄漏订阅（SIGLA-334）", async () => {
    vi.useFakeTimers();
    widgetState.saveCallbackMode = "dropped";
    mount(
      <TradingViewKlineWidget
        ticker="perp:BTC"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
        onQuickOrderPoint={vi.fn()}
      />,
    );
    await act(async () => undefined);

    act(() => root?.unmount());
    root = null;

    expect(widgetState.unsubscribe).toHaveBeenCalledTimes(2);
    expect(widgetState.remove).not.toHaveBeenCalled();
    act(() => vi.runAllTimers());
    expect(widgetState.remove).toHaveBeenCalledOnce();
  });

  it("autosave 只存用户画线，我方注入的快捷下单线不落盘（SIGLA-223）", async () => {
    const userDrawings = createDrawings("perp:BTC", "btc-trend-line");
    const injected = createDrawings("perp:BTC", "quick-order-shape").sources?.get(
      "quick-order-shape" as EntityId,
    );
    userDrawings.sources?.set("quick-order-shape" as EntityId, injected ?? null);
    widgetState.lineToolsState = userDrawings;
    widgetState.unsavableEntityIds = new Set(["quick-order-shape"]);

    mount(
      <TradingViewKlineWidget
        ticker="perp:BTC"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
      />,
    );
    await act(async () => undefined);

    act(() => {
      widgetState.autoSaveHandler?.();
    });

    const saved = window.localStorage.getItem("sigla.chart.drawings.v1.perp%3ABTC") ?? "";
    expect(saved).toContain("btc-trend-line");
    expect(saved).not.toContain("quick-order-shape");
  });

  it("恢复画线未完成时忽略 autosave，避免用中间空态覆盖已保存画线", () => {
    const layout = { charts: [{ interval: "15", studies: ["Volume", "RSI"] }] };
    const btcDrawings = createDrawings("perp:BTC", "btc-trend-line");
    saveChartLayout(layout);
    saveChartDrawings("perp:BTC", btcDrawings);
    widgetState.applyLineToolsStatePromise = new Promise(() => undefined);
    mount(
      <TradingViewKlineWidget
        ticker="perp:BTC"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
      />,
    );

    act(() => {
      widgetState.symbolSwitchPending = false;
      widgetState.symbolLoadedCallbacks[0]?.();
      widgetState.autoSaveHandler?.();
    });

    const savedBtc = window.localStorage.getItem("sigla.chart.drawings.v1.perp%3ABTC");
    expect(savedBtc).toContain("btc-trend-line");
  });

  it("切 ticker 保存离场画线并只恢复目标 ticker 的画线", async () => {
    const btcDrawings = createDrawings("perp:BTC", "btc-trend-line");
    const ethDrawings = createDrawings("perp:ETH", "eth-trend-line");
    saveChartDrawings("perp:ETH", ethDrawings);
    widgetState.lineToolsState = btcDrawings;
    mount(
      <TradingViewKlineWidget
        ticker="perp:BTC"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
      />,
    );
    await act(async () => undefined);

    act(() => {
      root?.render(
        <TradingViewKlineWidget
          ticker="perp:ETH"
          symbolResolver={() => SPEC}
          theme="dark"
          lang="en"
        />,
      );
    });
    await act(async () => {
      widgetState.symbolSwitchPending = false;
      widgetState.symbolLoadedCallbacks[0]?.();
    });

    expect(widgetState.applyLineToolsState).toHaveBeenCalledExactlyOnceWith(ethDrawings);
    const savedBtc = window.localStorage.getItem("sigla.chart.drawings.v1.perp%3ABTC");
    expect(savedBtc).toContain("btc-trend-line");
    expect(savedBtc).not.toContain("eth-trend-line");
  });

  // 回归（SIGLA-82）：首载 onChartReady ≠ bar 已加载。此窗口内创建持仓线 vendor 会抛
  // "Value is null" 崩整页——叠加层必须等 dataReady 才应用。
  it("首载 bar 未就绪时不创建叠加层，dataReady 后按当前 props 重放", async () => {
    widgetState.dataLoaded = false;
    mount(
      <TradingViewKlineWidget
        ticker="perp:ETH"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
        positionLine={POSITION_LINE}
      />,
    );

    expect(widgetState.createPositionLine).not.toHaveBeenCalled();

    // 叠加层现在还要等画线恢复落地（SIGLA-225 的恢复窗口门），故 flush 微任务。
    await act(async () => {
      widgetState.dataLoaded = true;
      widgetState.dataReadyCallbacks.forEach((callback) => {
        callback();
      });
    });

    expect(widgetState.createPositionLine).toHaveBeenCalledOnce();
  });

  it("TV 报符号已换后清空叠加层，数据加载后按当前 props 重放", async () => {
    mount(
      <TradingViewKlineWidget
        ticker="perp:ETH"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
        positionLine={POSITION_LINE}
      />,
    );

    // 首载同样要等画线恢复落地后叠加层才铺（SIGLA-225）。
    await act(async () => undefined);

    expect(widgetState.createPositionLine).toHaveBeenCalledOnce();
    expect(widgetState.removeLine).not.toHaveBeenCalled();

    act(() => {
      root?.render(
        <TradingViewKlineWidget
          ticker="perp:BTC"
          symbolResolver={() => SPEC}
          theme="dark"
          lang="en"
          positionLine={{ ...POSITION_LINE, price: "64000" }}
        />,
      );
    });
    act(() => {
      widgetState.symbolChangedHandlers.forEach((handler) => {
        handler();
      });
    });
    expect(widgetState.removeLine).toHaveBeenCalledOnce();
    expect(widgetState.createPositionLine).toHaveBeenCalledOnce();

    await act(async () => {
      widgetState.symbolSwitchPending = false;
      widgetState.symbolLoadedCallbacks.forEach((callback) => {
        callback();
      });
    });

    // 旧币的线真被 vendor remove 掉，新币数据到达后按当前 props 重建。
    expect(widgetState.createPositionLine).toHaveBeenCalledTimes(2);
    expect(widgetState.refreshMarks).toHaveBeenCalled();
  });

  it.each(["resolve", "reject", "dispose"])(
    "旧身份请求%s后，先结束callback再安全刷新当前vendor窗口",
    async (mode) => {
      let complete: () => void = () => undefined;
      const provider = () =>
        new Promise<readonly []>((resolve, reject) => {
          complete =
            mode === "reject" ? () => reject(new Error("cancelled old window")) : () => resolve([]);
        });
      const render = (version: string) => (
        <TradingViewKlineWidget
          ticker="perp:ETH"
          symbolResolver={() => SPEC}
          theme="dark"
          lang="en"
          onRequestTradeMarkers={provider}
          tradeMarkersVersion={version}
        />
      );
      mount(render("testnet:0"));
      const datafeed = widgetState.constructorOptions!.datafeed;
      const symbol = await new Promise<LibrarySymbolInfo>((resolve, reject) =>
        datafeed.resolveSymbol("perp:ETH", resolve, reject),
      );
      const callback = vi.fn();
      datafeed.getMarks!(symbol, 1, 2, callback, "15" as ResolutionString);
      act(() => root?.render(render("mainnet:0")));
      widgetState.clearMarks.mockClear();
      widgetState.refreshMarks.mockClear();
      vi.useFakeTimers();
      await act(async () => {
        complete();
        await Promise.resolve();
      });
      expect(callback).toHaveBeenCalledExactlyOnceWith([]);
      expect(widgetState.clearMarks).not.toHaveBeenCalled();
      if (mode === "dispose") act(() => root?.render(null));
      act(() => vi.runOnlyPendingTimers());
      expect(widgetState.clearMarks).toHaveBeenCalledTimes(mode === "dispose" ? 0 : 1);
      expect(widgetState.refreshMarks).toHaveBeenCalledTimes(mode === "dispose" ? 0 : 1);
      vi.useRealTimers();
    },
  );

  it("成交标记变少 / 清空时先 clearMarks 再 refreshMarks（refreshMarks 只增补不删旧标记，SIGLA-1035）", async () => {
    const marker = { id: "1", time: 1_700_000_100, side: "buy" as const, text: "Open Long" };
    const render = (tradeMarkers: readonly (typeof marker)[]): void => {
      root?.render(
        <TradingViewKlineWidget
          ticker="perp:ETH"
          symbolResolver={() => SPEC}
          theme="dark"
          lang="en"
          onRequestTradeMarkers={async () => tradeMarkers}
          tradeMarkersVersion={tradeMarkers.length}
        />,
      );
    };
    mount(
      <TradingViewKlineWidget
        ticker="perp:ETH"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
        onRequestTradeMarkers={async () => [marker]}
        tradeMarkersVersion={1}
      />,
    );
    await act(async () => undefined);
    widgetState.clearMarks.mockClear();
    widgetState.refreshMarks.mockClear();

    act(() => render([]));

    expect(widgetState.clearMarks).toHaveBeenCalledOnce();
    expect(widgetState.refreshMarks).toHaveBeenCalledOnce();
    expect(widgetState.clearMarks.mock.invocationCallOrder[0]).toBeLessThan(
      widgetState.refreshMarks.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("切 ticker 期间等 TV 确认新符号后再创建挂单线", async () => {
    mount(
      <TradingViewKlineWidget
        ticker="perp:ETH"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
      />,
    );

    expect(widgetState.createOrderLine).not.toHaveBeenCalled();

    expect(() => {
      act(() => {
        root?.render(
          <TradingViewKlineWidget
            ticker="perp:BTC"
            symbolResolver={() => SPEC}
            theme="dark"
            lang="en"
            orderLines={[BTC_ORDER_LINE]}
          />,
        );
      });
    }).not.toThrow();
    expect(widgetState.createOrderLine).not.toHaveBeenCalled();

    await act(async () => {
      widgetState.symbolSwitchPending = false;
      widgetState.symbolLoadedCallbacks.forEach((callback) => {
        callback();
      });
    });

    expect(widgetState.createOrderLine).toHaveBeenCalledOnce();
  });

  it("画线恢复期间直接建只读强平与订单线，完成后不重建（SIGLA-1211）", async () => {
    saveChartDrawings("perp:BTC", createDrawings("perp:BTC", "btc-trend-line"));
    let settleRestore: () => void = () => undefined;
    widgetState.applyLineToolsStatePromise = new Promise<void>((resolve) => {
      settleRestore = resolve;
    });

    mount(
      <TradingViewKlineWidget
        ticker="perp:ETH"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
      />,
    );

    act(() => {
      root?.render(
        <TradingViewKlineWidget
          ticker="perp:BTC"
          symbolResolver={() => SPEC}
          theme="dark"
          lang="en"
          positionLine={{ ...POSITION_LINE, liquidationPrice: "62000" }}
          orderLines={[BTC_ORDER_LINE]}
        />,
      );
    });
    act(() => {
      widgetState.symbolSwitchPending = false;
      widgetState.symbolLoadedCallbacks.forEach((callback) => {
        callback();
      });
    });

    expect(widgetState.applyLineToolsState).toHaveBeenCalledOnce();
    expect(widgetState.createOrderLine).toHaveBeenCalledTimes(2);
    expect(widgetState.createShape).not.toHaveBeenCalled();

    await act(async () => {
      settleRestore();
      await widgetState.applyLineToolsStatePromise;
    });

    expect(widgetState.createOrderLine).toHaveBeenCalledTimes(2);
    expect(widgetState.createShape).not.toHaveBeenCalled();
  });

  it("连续切 ticker 时忽略旧符号迟到的数据加载 callback", async () => {
    mount(
      <TradingViewKlineWidget
        ticker="perp:ETH"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
      />,
    );

    act(() => {
      root?.render(
        <TradingViewKlineWidget
          ticker="perp:BTC"
          symbolResolver={() => SPEC}
          theme="dark"
          lang="en"
          orderLines={[BTC_ORDER_LINE]}
        />,
      );
    });
    act(() => {
      root?.render(
        <TradingViewKlineWidget
          ticker="perp:SOL"
          symbolResolver={() => SPEC}
          theme="dark"
          lang="en"
          orderLines={[{ ...BTC_ORDER_LINE, id: "sol-order", price: "120" }]}
        />,
      );
    });

    act(() => {
      widgetState.symbolLoadedCallbacks[0]?.();
    });
    expect(widgetState.createOrderLine).not.toHaveBeenCalled();

    await act(async () => {
      widgetState.symbolSwitchPending = false;
      widgetState.symbolLoadedCallbacks[1]?.();
    });
    expect(widgetState.createOrderLine).toHaveBeenCalledOnce();
  });

  it("切 theme 走 changeTheme 并重放 overrides，不重建 widget", async () => {
    mount(
      <TradingViewKlineWidget
        ticker="perp:ETH"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
      />,
    );

    expect(widgetState.construct).toHaveBeenCalledOnce();
    expect(widgetState.changeTheme).not.toHaveBeenCalled();

    await act(async () => {
      root?.render(
        <TradingViewKlineWidget
          ticker="perp:ETH"
          symbolResolver={() => SPEC}
          theme="light"
          lang="en"
        />,
      );
    });

    expect(widgetState.construct).toHaveBeenCalledOnce();
    expect(widgetState.remove).not.toHaveBeenCalled();
    // 主题真相源是 app，不该进 TV 的 undo 栈。
    expect(widgetState.changeTheme).toHaveBeenCalledExactlyOnceWith("light", { disableUndo: true });
    // changeTheme 会把颜色类 override 冲回主题默认，故必须在其 resolve 后重放。
    expect(widgetState.applyOverrides).toHaveBeenCalledWith(
      expect.objectContaining({ "paneProperties.background": expect.any(String) }),
    );
    expect(widgetState.applyStudyOverrides).toHaveBeenCalledWith(
      "volume-study",
      expect.objectContaining({ "volume.color.0": expect.any(String) }),
    );
  });

  it("切涨跌配色档就地重涂蜡烛与量柱，不重建 widget、不换主题", async () => {
    mount(
      <TradingViewKlineWidget
        ticker="perp:ETH"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
        candleColors={{ up: "#1ec490", down: "#ee4f5b" }}
      />,
    );

    expect(widgetState.construct).toHaveBeenCalledOnce();

    await act(async () => {
      root?.render(
        <TradingViewKlineWidget
          ticker="perp:ETH"
          symbolResolver={() => SPEC}
          theme="dark"
          lang="en"
          candleColors={{ up: "#ee4f5b", down: "#1ec490" }}
        />,
      );
    });

    expect(widgetState.construct).toHaveBeenCalledOnce();
    expect(widgetState.remove).not.toHaveBeenCalled();
    expect(widgetState.changeTheme).not.toHaveBeenCalled();
    expect(widgetState.applyOverrides).toHaveBeenCalledWith(
      expect.objectContaining({
        "mainSeriesProperties.candleStyle.upColor": "#ee4f5b",
        "mainSeriesProperties.candleStyle.downColor": "#1ec490",
      }),
    );
    // 量柱：默认值（此后新建的 Volume）+ 已上图的 Volume 实例都换色；非 Volume 指标不动。
    expect(widgetState.applyStudiesOverrides).toHaveBeenCalledExactlyOnceWith({
      "volume.volume.color.0": "#1ec490",
      "volume.volume.color.1": "#ee4f5b",
    });
    expect(widgetState.applyStudyOverrides).toHaveBeenCalledExactlyOnceWith("volume-study", {
      "volume.color.0": "#1ec490",
      "volume.color.1": "#ee4f5b",
    });
  });

  it("priceDecimals 变化走 minTick override，不重建 widget、不换符号", () => {
    mount(
      <TradingViewKlineWidget
        ticker="perp:ETH"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
      />,
    );

    expect(widgetState.construct).toHaveBeenCalledOnce();

    act(() => {
      root?.render(
        <TradingViewKlineWidget
          ticker="perp:ETH"
          symbolResolver={() => ({ ...SPEC, priceDecimals: 4 })}
          theme="dark"
          lang="en"
        />,
      );
    });

    expect(widgetState.construct).toHaveBeenCalledOnce();
    expect(widgetState.remove).not.toHaveBeenCalled();
    expect(widgetState.setSymbol).not.toHaveBeenCalled();
    expect(widgetState.applyOverrides).toHaveBeenCalledExactlyOnceWith({
      "mainSeriesProperties.minTick": "10000,1,false",
    });
  });

  it("快捷下单接线从有到无（perp→spot）不重建 widget，只走 setSymbol", () => {
    mount(
      <TradingViewKlineWidget
        ticker="perp:ETH"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
        onQuickOrderPoint={vi.fn()}
        onQuickOrderSettingsOpen={vi.fn()}
      />,
    );

    expect(widgetState.construct).toHaveBeenCalledOnce();

    // spot 不提供快捷下单：两个回调一起消失。它们曾在构造 deps 里 ⇒ 会整体重建。
    act(() => {
      root?.render(
        <TradingViewKlineWidget
          ticker="spot:@107"
          symbolResolver={() => SPEC}
          theme="dark"
          lang="en"
        />,
      );
    });

    expect(widgetState.construct).toHaveBeenCalledOnce();
    expect(widgetState.remove).not.toHaveBeenCalled();
    expect(widgetState.setSymbol).toHaveBeenCalledExactlyOnceWith("spot:@107");
  });

  it("切主题后连 minTick 一起重放，价格轴小数位不退回构造期的值", async () => {
    const wideSpec = { ...SPEC, priceDecimals: 4 };
    mount(
      <TradingViewKlineWidget
        ticker="perp:ETH"
        symbolResolver={() => SPEC}
        theme="dark"
        lang="en"
      />,
    );

    // 先让价格跨量级：小数位 2 → 4，minTick 就地施加。
    act(() => {
      root?.render(
        <TradingViewKlineWidget
          ticker="perp:ETH"
          symbolResolver={() => wideSpec}
          theme="dark"
          lang="en"
        />,
      );
    });
    expect(widgetState.applyOverrides).toHaveBeenCalledExactlyOnceWith({
      "mainSeriesProperties.minTick": "10000,1,false",
    });

    // 再切主题：changeTheme 会冲掉已施加的 override，重放必须把 minTick 一起带上。
    await act(async () => {
      root?.render(
        <TradingViewKlineWidget
          ticker="perp:ETH"
          symbolResolver={() => wideSpec}
          theme="light"
          lang="en"
        />,
      );
    });

    expect(widgetState.applyOverrides).toHaveBeenLastCalledWith(
      expect.objectContaining({ "mainSeriesProperties.minTick": "10000,1,false" }),
    );
  });
});
/* eslint-enable max-lines -- 生命周期回归共用的 vendor 替身到此结束。 */
