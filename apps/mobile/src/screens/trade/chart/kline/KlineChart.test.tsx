import { act, type ReactElement } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { setColorPreference, setUpTone } from "@sigla/trade-settings";

import { paletteTable } from "../../../../platform/theme/palette";
import { applyThemePreference, useMobileThemeStore } from "../../../../platform/theme/themeState";
import { nativeSheetFake } from "../../../../ui/testing";
import { ensureChartLibrary, writeDatafeedBundle } from "./chartLibrary";
import { KlineChart } from "./KlineChart";
import { fakePerpChartMarket } from "./runtime-bridge/klineChartTestMarket";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const candleFeed = {
  getCandleSnapshot: vi.fn(),
  subscribeCandles: vi.fn(() => vi.fn()),
};
const mockFileSystem = vi.hoisted(() => ({
  documents: new Map<string, string>(),
  /** 非 null 时 `write()` 挂起到它 resolve 才真正落盘（模拟 SDK 58 的异步写）。 */
  pendingWrite: null as Promise<void> | null,
}));
const mockWebView = vi.hoisted(() => ({
  injectedScripts: [] as string[],
}));
const mockAlert = vi.hoisted(() => vi.fn());
const mockKvStore = vi.hoisted(() => ({
  getItem: vi.fn().mockResolvedValue(null),
  setItem: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  ActivityIndicator: "ActivityIndicator",
  Alert: { alert: mockAlert },
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ height: 800, width: 390 }),
}));
vi.mock("expo-sqlite/kv-store", () => ({
  Storage: mockKvStore,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../../ui", async () => ({
  Icon: "Ionicons",
  // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
  ...(await vi.importActual<typeof import("../../../../ui/foundation/toneClass")>(
    "../../../../ui/foundation/toneClass",
  )),
  ...(await vi.importActual<typeof import("../../../../ui/trading/signed-text/SignedText")>(
    "../../../../ui/trading/signed-text/SignedText",
  )),
  ...(await vi.importActual("../../../../ui/primitives/divider/Divider")),
  ...(await vi.importActual("../../../../ui/primitives/pill-tabs/PillTabs")),
  ...(await vi.importActual("../../../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../../../ui/patterns/loading-panel/LoadingPanel")),
  Spinner: "Spinner",
  ...(await vi.importActual("../../../../ui/infra/sheet/nativeSheetMetrics")),
  ...(await vi.importActual("../../../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../../../ui/infra/sheet/useSheet")),
  ...(await vi.importActual("../../../../ui/infra/sheet/SheetScrollView")),
  ...(await vi.importActual("../../../../ui/foundation/radius")),
  IconButton: "IconButton",
  SettingsGroup: "SettingsGroup",
  SettingsRow: "SettingsRow",
  SheetHeader: "SheetHeader",
  Input: "Input",
  SheetFlashList: "SheetFlashList",
}));
vi.mock("react-native-webview", async () => {
  const { createElement, forwardRef, useImperativeHandle } = await import("react");
  return {
    WebView: forwardRef(function MockWebView(props: { readonly accessibilityLabel?: string }, ref) {
      useImperativeHandle(ref, () => ({
        injectJavaScript: (script: string) => {
          mockWebView.injectedScripts.push(script);
        },
      }));
      return createElement("WebView", props);
    }),
  };
});
vi.mock("@sigla/i18n-locales", () => ({ toTradingViewLocale: () => "en" }));
vi.mock("../../../../platform/i18n/localeStore", () => ({
  useMobileLocaleStore: (selector: (state: { locale: string }) => string) =>
    selector({ locale: "en-US" }),
}));
vi.mock("expo-file-system", () => ({
  File: class MockFile {
    readonly uri: string;
    exists = true;

    constructor(base: { uri: string }, name: string) {
      this.uri = `${base.uri}${name}`;
    }

    // SDK 58 起 `write()` 异步：落盘发生在 Promise 结算之后。
    async write(contents: string): Promise<void> {
      await (mockFileSystem.pendingWrite ?? Promise.resolve());
      mockFileSystem.documents.set(this.uri, contents);
    }

    delete(): void {
      this.exists = false;
      mockFileSystem.documents.delete(this.uri);
    }
  },
}));
vi.mock("./chartLibrary", () => ({
  ensureChartLibrary: vi.fn(),
  writeDatafeedBundle: vi.fn(),
}));

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolvePromise: ((value: T) => void) | undefined;
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });
  return {
    promise,
    resolve: (value) => {
      if (resolvePromise === undefined) throw new Error("Deferred promise is not initialized");
      resolvePromise(value);
    },
  };
}

function findHostComponents(container: TestInstance, type: string): ReadonlyArray<TestInstance> {
  return container.queryAll((element) => element.type === type);
}

function readBridgeSession(hostUri: string): string {
  const html = mockFileSystem.documents.get(hostUri);
  const session = html?.match(/bridgeSession":"([^"]+)/)?.[1];
  if (session === undefined) throw new Error(`Missing bridge session for ${hostUri}`);
  return session;
}

function createChartDirectory(): Awaited<ReturnType<typeof ensureChartLibrary>> {
  return { uri: "file:///chart/" } as Awaited<ReturnType<typeof ensureChartLibrary>>;
}

async function renderChart(coin: string, szDecimals: number) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => {
    renderer.render(
      <I18nProvider i18n={i18n}>
        <KlineChart candleFeed={candleFeed} market={fakePerpChartMarket(coin, szDecimals)} />
      </I18nProvider>,
    );
    await Promise.resolve();
  });
  return renderer;
}

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

function getByRole(container: TestInstance, role: string, label: string): TestInstance {
  const matches = container.queryAll(
    (element) =>
      element.props.accessibilityRole === role && element.props.accessibilityLabel === label,
  );
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing ${role}: ${label}`);
  return match;
}

function getByLabel(container: TestInstance, label: string): TestInstance {
  const matches = container.queryAll((element) => element.props.accessibilityLabel === label);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing accessibility label: ${label}`);
  return match;
}

const i18n = setupI18n({
  locale: "en-US",
  messages: {
    "en-US": {
      Chart: "Chart",
      "Couldn’t load chart.": "Couldn’t load chart.",
    },
  },
});

describe("KlineChart market identity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockKvStore.getItem.mockResolvedValue(null);
    mockKvStore.setItem.mockResolvedValue(undefined);
    mockFileSystem.documents.clear();
    mockFileSystem.pendingWrite = null;
    mockWebView.injectedScripts.length = 0;
    vi.mocked(writeDatafeedBundle).mockResolvedValue();
  });

  it("ETH→SOL 时立即撤下旧图并以新的 host document 加载 SOL", async () => {
    const chartDirectory = createChartDirectory();
    const solPreparation = createDeferred<typeof chartDirectory>();
    vi.mocked(ensureChartLibrary)
      .mockResolvedValueOnce(chartDirectory)
      .mockReturnValueOnce(solPreparation.promise);

    const renderer = await renderChart("ETH", 4);
    const ethWebView = findHostComponents(renderer.container, "WebView")[0];
    if (ethWebView === undefined) throw new Error("ETH WebView was not mounted");
    const ethHostUri = (ethWebView.props.source as { uri: string }).uri;

    await act(async () =>
      renderer.render(
        <I18nProvider i18n={i18n}>
          <KlineChart candleFeed={candleFeed} market={fakePerpChartMarket("SOL", 2)} />
        </I18nProvider>,
      ),
    );
    const webViewsWhileSolIsPreparing = findHostComponents(renderer.container, "WebView");
    const loadingIndicatorsWhileSolIsPreparing = findHostComponents(
      renderer.container,
      "ActivityIndicator",
    );

    await act(async () => {
      solPreparation.resolve(chartDirectory);
      await solPreparation.promise;
      await Promise.resolve();
    });
    const solWebView = findHostComponents(renderer.container, "WebView")[0];
    if (solWebView === undefined) throw new Error("SOL WebView was not mounted");
    const solHostUri = (solWebView.props.source as { uri: string }).uri;
    await act(async () => renderer.unmount());

    expect(webViewsWhileSolIsPreparing).toHaveLength(0);
    expect(loadingIndicatorsWhileSolIsPreparing).toHaveLength(1);
    expect(solHostUri).not.toBe(ethHostUri);
  });

  it("host HTML 落盘完成前不把 hostUri 交给 WebView", async () => {
    vi.mocked(ensureChartLibrary).mockResolvedValue(createChartDirectory());
    const write = createDeferred<undefined>();
    mockFileSystem.pendingWrite = write.promise.then(() => undefined);

    const renderer = await renderChart("ETH", 4);
    const webViewsWhileWriting = findHostComponents(renderer.container, "WebView");

    await act(async () => {
      write.resolve(undefined);
      await write.promise;
      await Promise.resolve();
    });
    const webView = findHostComponents(renderer.container, "WebView")[0];
    if (webView === undefined) throw new Error("ETH WebView was not mounted");
    const hostUri = (webView.props.source as { uri: string }).uri;
    const writtenWhenHandedOver = mockFileSystem.documents.has(hostUri);
    await act(async () => renderer.unmount());

    expect(webViewsWhileWriting).toHaveLength(0);
    expect(writtenWhenHandedOver).toBe(true);
  });

  it("host document 写好后仍显示 loading，直到 TradingView 与 study catalog 都 ready", async () => {
    const chartDirectory = createChartDirectory();
    vi.mocked(ensureChartLibrary).mockResolvedValue(chartDirectory);

    const renderer = await renderChart("ETH", 4);
    const webView = findHostComponents(renderer.container, "WebView")[0];
    if (webView === undefined) throw new Error("ETH WebView was not mounted");
    const hostUri = (webView.props.source as { uri: string }).uri;
    const bridgeSession = readBridgeSession(hostUri);
    const loadingBeforeReady = findHostComponents(renderer.container, "Spinner");

    await act(async () =>
      webView.props.onMessage({
        nativeEvent: {
          data: JSON.stringify({
            tag: "TV",
            type: "chart-ready",
            session: "obsolete-session",
            runtime: "obsolete-runtime",
          }),
        },
      }),
    );
    const loadingAfterObsoleteReady = findHostComponents(renderer.container, "Spinner");
    await act(async () =>
      webView.props.onMessage({
        nativeEvent: {
          data: JSON.stringify({
            tag: "TV",
            type: "chart-ready",
            session: bridgeSession,
            runtime: "runtime-1",
          }),
        },
      }),
    );
    const loadingAfterReady = findHostComponents(renderer.container, "Spinner");
    await act(async () =>
      webView.props.onMessage({
        nativeEvent: {
          data: JSON.stringify({
            tag: "TV",
            type: "study-catalog",
            session: bridgeSession,
            runtime: "runtime-1",
            studies: [],
          }),
        },
      }),
    );
    const loadingAfterCatalog = findHostComponents(renderer.container, "Spinner");
    await act(async () => renderer.unmount());

    expect(loadingBeforeReady).toHaveLength(1);
    expect(loadingAfterObsoleteReady).toHaveLength(1);
    expect(loadingAfterReady).toHaveLength(1);
    expect(loadingAfterCatalog).toHaveLength(0);
  });

  it("WebView 加载失败时撤下 host 并显示明确 error", async () => {
    const chartDirectory = createChartDirectory();
    vi.mocked(ensureChartLibrary).mockResolvedValue(chartDirectory);

    const renderer = await renderChart("ETH", 4);
    const webView = findHostComponents(renderer.container, "WebView")[0];
    if (webView === undefined) throw new Error("ETH WebView was not mounted");

    await act(async () =>
      webView.props.onError({ nativeEvent: { description: "Host document failed to load" } }),
    );
    const webViewsAfterError = findHostComponents(renderer.container, "WebView");
    const errorMessages = renderer.container.queryAll(
      (element) => element.type === "Text" && element.children.includes("Couldn’t load chart."),
    );
    await act(async () => renderer.unmount());

    expect(webViewsAfterError).toHaveLength(0);
    expect(errorMessages).toHaveLength(1);
  });

  it("切换 market 后以新 entity 恢复已成功 study，并保留 interval 与新 symbol", async () => {
    const chartDirectory = createChartDirectory();
    vi.mocked(ensureChartLibrary).mockResolvedValue(chartDirectory);

    const renderer = await renderChart("ETH", 4);
    const ethWebView = findHostComponents(renderer.container, "WebView")[0];
    if (ethWebView === undefined) throw new Error("ETH WebView was not mounted");
    const ethSession = readBridgeSession((ethWebView.props.source as { uri: string }).uri);
    await act(async () =>
      ethWebView.props.onMessage({
        nativeEvent: {
          data: JSON.stringify({
            tag: "TV",
            type: "study-catalog",
            session: ethSession,
            runtime: "eth-runtime",
            studies: ["Moving Average", "Moving Average Exponential", "Bollinger Bands", "RSI"],
          }),
        },
      }),
    );
    await act(async () => getByRole(renderer.container, "radio", "1h").props.onPress());
    await act(async () => getByRole(renderer.container, "checkbox", "MA").props.onPress());
    expect(mockWebView.injectedScripts).toContain(
      'window.__manageStudy && window.__manageStudy({"type":"add","requestId":"study-1","name":"Moving Average","forceOverlay":true}); true;',
    );
    await act(async () =>
      ethWebView.props.onMessage({
        nativeEvent: {
          data: JSON.stringify({
            tag: "TV",
            type: "study-added",
            session: ethSession,
            runtime: "eth-runtime",
            requestId: "study-1",
            name: "Moving Average",
            entityId: "eth-ma",
          }),
        },
      }),
    );

    await act(async () => {
      renderer.render(
        <I18nProvider i18n={i18n}>
          <KlineChart candleFeed={candleFeed} market={fakePerpChartMarket("SOL", 2)} />
        </I18nProvider>,
      );
      await Promise.resolve();
    });
    const solWebView = findHostComponents(renderer.container, "WebView")[0];
    if (solWebView === undefined) throw new Error("SOL WebView was not mounted");
    const solSession = readBridgeSession((solWebView.props.source as { uri: string }).uri);
    await act(async () =>
      solWebView.props.onMessage({
        nativeEvent: {
          data: JSON.stringify({
            tag: "TV",
            type: "study-catalog",
            session: solSession,
            runtime: "sol-runtime",
            studies: ["Moving Average", "Moving Average Exponential", "Bollinger Bands", "RSI"],
          }),
        },
      }),
    );
    await act(async () =>
      solWebView.props.onMessage({
        nativeEvent: {
          data: JSON.stringify({
            tag: "TV",
            type: "study-added",
            session: solSession,
            runtime: "sol-runtime",
            requestId: "study-2",
            name: "Moving Average",
            entityId: "sol-ma",
          }),
        },
      }),
    );
    const selectedInterval = getByRole(renderer.container, "radio", "1h");
    const selectedStudy = getByRole(renderer.container, "checkbox", "MA");
    const solChart = getByLabel(renderer.container, "Chart: SOL");
    await act(async () => renderer.unmount());

    expect(selectedInterval.props.accessibilityState).toEqual({ checked: true });
    expect(selectedStudy.props.accessibilityState).toEqual({ checked: true, disabled: false });
    expect(solChart).toBeDefined();
  });

  it("选择非默认类型后立即注入，并在同一 WebView load/reload 时重放当前类型", async () => {
    const chartDirectory = createChartDirectory();
    vi.mocked(ensureChartLibrary).mockResolvedValue(chartDirectory);

    const renderer = await renderChart("ETH", 4);

    // 图表类型入口照稿收进「图表设置」sheet：周期条右端只剩一枚 sliders 图标。
    expect(
      renderer.container.queryAll((element) => element.props.accessibilityLabel === "Chart type"),
    ).toHaveLength(0);
    await act(async () =>
      getByTestId(renderer.container, "chart-settings-trigger").props.onPress(),
    );
    // 图表设置 sheet 归图表自持（ADR-0233）：body 就在本树里；Chart type 是叠放其上的子选择器。
    expect(nativeSheetFake.sheet("chart-settings-native-sheet").mounted).toBe(true);
    await act(async () =>
      getByTestId(renderer.container, "chart-settings-chart-type").props.onPress(),
    );
    expect(nativeSheetFake.sheet("chart-type-native-sheet").mounted).toBe(true);
    await act(async () => getByRole(renderer.container, "radio", "Heikin Ashi").props.onPress());

    expect(mockWebView.injectedScripts).toContain(
      "window.__setChartType && window.__setChartType(8); true;",
    );
    // 选完回到父层「图表设置」（子层关闭、父层仍在），行上的值已是新类型。
    expect(nativeSheetFake.sheet("chart-type-native-sheet").mounted).toBe(false);
    expect(nativeSheetFake.sheet("chart-settings-native-sheet").mounted).toBe(true);
    const chartTypeControl = getByTestId(renderer.container, "chart-settings-chart-type").props
      .control as ReactElement<{ children: ReadonlyArray<ReactElement<{ testID?: string }>> }>;
    expect(chartTypeControl.props.children[0]?.props.testID).toBe(
      "chart-settings-chart-type-value-heikinAshi",
    );

    const webView = findHostComponents(renderer.container, "WebView")[0];
    if (webView === undefined) throw new Error("ETH WebView was not mounted");
    mockWebView.injectedScripts.length = 0;
    await act(async () => webView.props.onLoadEnd());
    await act(async () => webView.props.onLoadEnd());

    // 每次 load 补放三样：主题（SIGLA-520，与 resolution/chartType 同一道兜底）+ resolution + 类型。
    // 主题脚本体积大且随 palette 变，故只按前缀断言顺序，值本身归 chartHost.test.ts。
    expect(
      mockWebView.injectedScripts.map((script) => script.slice(0, script.indexOf("(") + 1)),
    ).toEqual([
      "window.__setTheme && window.__setTheme(",
      "window.__setResolution && window.__setResolution(",
      "window.__setChartType && window.__setChartType(",
      "window.__setTheme && window.__setTheme(",
      "window.__setResolution && window.__setResolution(",
      "window.__setChartType && window.__setChartType(",
    ]);
    await act(async () => renderer.unmount());
  });

  it("切换配色偏好就地换蜡烛色：注入的色值等于 paletteTable，且不重建 host document（SIGLA-802）", async () => {
    const chartDirectory = createChartDirectory();
    vi.mocked(ensureChartLibrary).mockResolvedValue(chartDirectory);

    const renderer = await renderChart("BTC", 5);
    const hostBuildsBefore = vi.mocked(ensureChartLibrary).mock.calls.length;
    mockWebView.injectedScripts.length = 0;

    await act(async () => {
      setColorPreference("brand");
      setUpTone("warm");
      applyThemePreference("light");
    });

    const resolvedTheme = useMobileThemeStore.getState().resolved;
    expect(resolvedTheme).toBe("light");
    const { longFill, shortFill } = paletteTable.plain.base[resolvedTheme].brand.warm;
    const themeScript = mockWebView.injectedScripts.find((script) =>
      script.startsWith("window.__setTheme"),
    );
    if (themeScript === undefined) throw new Error("配色偏好切换未触发 __setTheme 注入");

    // 边框/影线色与涨跌色同源同值（chartHost.ts 的 overrides 构造），此处只抽样断言涨跌色本身，
    // 逐字段矩阵覆盖归 chartHost.test.ts；这里验的是「真按用户偏好走了这条 in-place 注入链路」。
    // 实心蜡烛取填充口径（longFill/shortFill）：按 token 语义，色块引用 fill 槽而不是文字槽。
    expect(themeScript).toContain(`"mainSeriesProperties.candleStyle.upColor":"${longFill}"`);
    expect(themeScript).toContain(`"mainSeriesProperties.candleStyle.downColor":"${shortFill}"`);
    // Volume 与蜡烛同源：量柱涨跌色也在同一条 in-place 注入里。
    expect(themeScript).toContain(`"volume.volume.color.0":"${shortFill}"`);
    expect(themeScript).toContain(`"volume.volume.color.1":"${longFill}"`);
    // 就地换主题（SIGLA-520 沿用）：配色/主题切换不重建 host document、不重新拉库。
    expect(vi.mocked(ensureChartLibrary).mock.calls.length).toBe(hostBuildsBefore);

    await act(async () => renderer.unmount());
    setColorPreference("classic");
    setUpTone("cool");
    applyThemePreference("system");
  });

  it("ETH→SOL→ETH 乱序完成时最终 host document 仍属于最后一次 ETH", async () => {
    const chartDirectory = createChartDirectory();
    const solPreparation = createDeferred<typeof chartDirectory>();
    const finalEthPreparation = createDeferred<typeof chartDirectory>();
    vi.mocked(ensureChartLibrary)
      .mockResolvedValueOnce(chartDirectory)
      .mockReturnValueOnce(solPreparation.promise)
      .mockReturnValueOnce(finalEthPreparation.promise);

    const renderer = await renderChart("ETH", 4);
    const firstEthWebView = findHostComponents(renderer.container, "WebView")[0];
    if (firstEthWebView === undefined) throw new Error("First ETH WebView was not mounted");
    const firstEthHostUri = (firstEthWebView.props.source as { uri: string }).uri;

    await act(async () =>
      renderer.render(
        <I18nProvider i18n={i18n}>
          <KlineChart candleFeed={candleFeed} market={fakePerpChartMarket("SOL", 2)} />
        </I18nProvider>,
      ),
    );
    await act(async () =>
      renderer.render(
        <I18nProvider i18n={i18n}>
          <KlineChart candleFeed={candleFeed} market={fakePerpChartMarket("ETH", 4)} />
        </I18nProvider>,
      ),
    );
    const webViewsWhileFinalEthIsPreparing = findHostComponents(renderer.container, "WebView");

    await act(async () => {
      finalEthPreparation.resolve(chartDirectory);
      await finalEthPreparation.promise;
      await Promise.resolve();
    });
    const finalEthWebView = findHostComponents(renderer.container, "WebView")[0];
    if (finalEthWebView === undefined) throw new Error("Final ETH WebView was not mounted");
    const finalEthHostUri = (finalEthWebView.props.source as { uri: string }).uri;

    await act(async () => {
      solPreparation.resolve(chartDirectory);
      await solPreparation.promise;
      await Promise.resolve();
    });
    const finalChart = getByLabel(renderer.container, "Chart: ETH");
    await act(async () => renderer.unmount());

    expect(webViewsWhileFinalEthIsPreparing).toHaveLength(0);
    expect(finalEthHostUri).not.toBe(firstEthHostUri);
    expect(finalChart).toBeDefined();
  });
});
