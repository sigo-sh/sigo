import { act } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { setNumberFormat } from "@sigla/trade-settings";

import { ensureChartLibrary, writeDatafeedBundle } from "../chartLibrary";
import { KlineChart } from "../KlineChart";
import { fakePerpChartMarket } from "./klineChartTestMarket";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const candleFeed = {
  getCandleSnapshot: vi.fn(),
  subscribeCandles: vi.fn(() => vi.fn()),
};
const mockFileSystem = vi.hoisted(() => ({ documents: new Map<string, string>() }));
const mockWebView = vi.hoisted(() => ({ injectedScripts: [] as string[] }));
const mockKvStore = vi.hoisted(() => ({
  getItem: vi.fn().mockResolvedValue(null),
  setItem: vi.fn().mockResolvedValue(undefined),
  removeItem: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  ActivityIndicator: "ActivityIndicator",
  Alert: { alert: vi.fn() },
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
vi.mock("../../../../../ui", async () => ({
  // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
  ...(await vi.importActual<typeof import("../../../../../ui/foundation/toneClass")>(
    "../../../../../ui/foundation/toneClass",
  )),
  ...(await vi.importActual<typeof import("../../../../../ui/trading/signed-text/SignedText")>(
    "../../../../../ui/trading/signed-text/SignedText",
  )),
  ...(await vi.importActual("../../../../../ui/primitives/divider/Divider")),
  ...(await vi.importActual("../../../../../ui/primitives/pill-tabs/PillTabs")),
  ...(await vi.importActual("../../../../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../../../../ui/patterns/loading-panel/LoadingPanel")),
  Spinner: "Spinner",
  ...(await vi.importActual("../../../../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../../../../ui/infra/sheet/useSheet")),
  ...(await vi.importActual("../../../../../ui/infra/sheet/SheetScrollView")),
  ...(await vi.importActual("../../../../../ui/foundation/radius")),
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
    WebView: forwardRef(function MockWebView(props: object, ref) {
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
vi.mock("../../../../../platform/i18n/localeStore", () => ({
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

    write(contents: string): void {
      mockFileSystem.documents.set(this.uri, contents);
    }

    delete(): void {
      this.exists = false;
      mockFileSystem.documents.delete(this.uri);
    }
  },
}));
vi.mock("../chartLibrary", () => ({
  ensureChartLibrary: vi.fn(),
  writeDatafeedBundle: vi.fn(),
}));

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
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

function readBridgeSession(hostUri: string): string {
  const html = mockFileSystem.documents.get(hostUri);
  const session = html?.match(/bridgeSession":"([^"]+)/)?.[1];
  if (session === undefined) throw new Error(`Missing bridge session for ${hostUri}`);
  return session;
}

type TestRenderer = ReturnType<typeof createRoot>;

const STORED_PREFERENCES = JSON.stringify({
  version: 2,
  resolution: "60",
  chartType: "line",
  indicatorIds: ["Moving Average", "Retired Study"],
});
const CHART_DIRECTORY = { uri: "file:///chart/" } as Awaited<ReturnType<typeof ensureChartLibrary>>;

function getWebView(container: TestInstance): TestInstance {
  const webView = container.queryAll((element) => element.type === "WebView")[0];
  if (webView === undefined) throw new Error("Chart WebView was not mounted");
  return webView;
}

function getIndicatorGate(container: TestInstance): TestInstance {
  const gate = container.queryAll(
    (element) => element.props.testID === "chart-indicators-restore-gate",
  )[0];
  if (gate === undefined) throw new Error("Missing indicator restore gate");
  return gate;
}

function expectLoading(container: TestInstance, isLoading: boolean): void {
  expect(container.queryAll((element) => element.type === "Spinner")).toHaveLength(
    isLoading ? 1 : 0,
  );
}

function expectIndicatorGate(container: TestInstance, isHidden: boolean): void {
  const gate = getIndicatorGate(container);
  expect(gate.props).toMatchObject({
    accessibilityElementsHidden: isHidden,
    pointerEvents: isHidden ? "none" : "auto",
  });
  expect(gate.props.className).toBe(isHidden ? "opacity-0" : undefined);
}

function expectNotHydrated(container: TestInstance): void {
  expect(container.queryAll((element) => element.type === "WebView")).toHaveLength(0);
  expect(
    container.queryAll((element) => element.props.testID === "chart-settings-trigger"),
  ).toHaveLength(0);
}

function expectRestoredNativeControls(container: TestInstance): void {
  expect(getByRole(container, "radio", "1h").props.accessibilityState).toEqual({ checked: true });
  // 图表类型入口照稿收进「图表设置」sheet，周期条右端只剩这一枚图标（sheet body 不在本树内）。
  expect(
    container.queryAll((element) => element.props.testID === "chart-settings-trigger"),
  ).toHaveLength(1);
}

function expectMovingAverageActive(container: TestInstance): void {
  expect(getByRole(container, "checkbox", "MA").props.accessibilityState).toEqual({
    checked: true,
    disabled: false,
  });
}

function expectRestoredHost(webView: TestInstance): void {
  const hostUri = (webView.props.source as { uri: string }).uri;
  const hostHtml = mockFileSystem.documents.get(hostUri);
  expect(hostHtml).toContain('symbol: "ETH", interval: "60"');
  expect(hostHtml).toContain("pendingChartType = 2");
}

function expectMovingAverageSaved(): void {
  expect(JSON.parse(String(mockKvStore.setItem.mock.lastCall?.[1]))).toMatchObject({
    version: 2,
    resolution: "60",
    chartType: "line",
    indicatorIds: ["Moving Average"],
  });
}

async function renderChart(
  renderer: TestRenderer,
  coin: string,
  szDecimals: number,
): Promise<void> {
  await act(async () => {
    renderer.render(
      <I18nProvider i18n={i18n}>
        <KlineChart candleFeed={candleFeed} market={fakePerpChartMarket(coin, szDecimals)} />
      </I18nProvider>,
    );
    await Promise.resolve();
  });
}

async function sendHostMessage(
  webView: TestInstance,
  message: Readonly<Record<string, unknown>>,
): Promise<void> {
  await act(async () =>
    webView.props.onMessage({ nativeEvent: { data: JSON.stringify(message) } }),
  );
}

function sessionFor(webView: TestInstance): string {
  return readBridgeSession((webView.props.source as { uri: string }).uri);
}

async function sendReady(webView: TestInstance, runtime: string): Promise<void> {
  await sendHostMessage(webView, {
    tag: "TV",
    type: "chart-ready",
    session: sessionFor(webView),
    runtime,
  });
}

async function sendCatalog(webView: TestInstance, runtime: string): Promise<void> {
  await sendHostMessage(webView, {
    tag: "TV",
    type: "study-catalog",
    session: sessionFor(webView),
    runtime,
    studies: ["Moving Average", "MACD"],
  });
}

async function sendMovingAverageAdded(
  webView: TestInstance,
  runtime: string,
  requestId: string,
  entityId: string,
): Promise<void> {
  await sendHostMessage(webView, {
    tag: "TV",
    type: "study-added",
    session: sessionFor(webView),
    runtime,
    requestId,
    name: "Moving Average",
    entityId,
  });
}

const i18n = setupI18n({ locale: "en-US", messages: { "en-US": {} } });

describe("KlineChart preferences runtime", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFileSystem.documents.clear();
    mockWebView.injectedScripts.length = 0;
    vi.mocked(writeDatafeedBundle).mockResolvedValue();
  });

  it("hydrate 前不创建默认图表，完成后直接恢复控件、host 与 runtime study", async () => {
    const preferencesRead = createDeferred<string | null>();
    vi.mocked(ensureChartLibrary).mockResolvedValue(CHART_DIRECTORY);
    mockKvStore.getItem.mockImplementation((key: string) =>
      key.includes("chart-preferences") ? preferencesRead.promise : Promise.resolve(null),
    );

    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await renderChart(renderer, "ETH", 4);
    expectNotHydrated(renderer.container);

    preferencesRead.resolve(STORED_PREFERENCES);
    await act(async () => {
      await preferencesRead.promise;
      await Promise.resolve();
    });

    expectRestoredNativeControls(renderer.container);
    expectIndicatorGate(renderer.container, true);
    const webView = getWebView(renderer.container);
    expectRestoredHost(webView);

    await sendReady(webView, "restored-runtime");
    expectLoading(renderer.container, true);
    expectIndicatorGate(renderer.container, true);
    await sendCatalog(webView, "restored-runtime");
    expectLoading(renderer.container, true);
    expect(mockWebView.injectedScripts).toContain(
      'window.__manageStudy && window.__manageStudy({"type":"add","requestId":"study-1","name":"Moving Average","forceOverlay":true}); true;',
    );
    expect(mockWebView.injectedScripts.join("\n")).not.toContain("Retired Study");

    await sendMovingAverageAdded(webView, "restored-runtime", "study-1", "restored-ma");
    expectLoading(renderer.container, false);
    expectIndicatorGate(renderer.container, false);
    expectMovingAverageActive(renderer.container);
    await vi.waitFor(() => expect(mockKvStore.setItem).toHaveBeenCalled());
    expectMovingAverageSaved();

    await act(async () => renderer.unmount());
  });

  it("屏内切 market 时等待新 runtime 恢复全局指标后再 reveal", async () => {
    vi.mocked(ensureChartLibrary).mockResolvedValue(CHART_DIRECTORY);
    mockKvStore.getItem.mockImplementation((key: string) =>
      Promise.resolve(key.includes("chart-preferences") ? STORED_PREFERENCES : null),
    );
    const renderer = createRoot({ textComponentTypes: ["Text"] });

    await renderChart(renderer, "ETH", 4);
    const ethWebView = getWebView(renderer.container);
    await sendReady(ethWebView, "eth-runtime");
    await sendCatalog(ethWebView, "eth-runtime");
    await sendMovingAverageAdded(ethWebView, "eth-runtime", "study-1", "eth-ma");
    expectLoading(renderer.container, false);

    await renderChart(renderer, "SOL", 2);
    const solWebView = getWebView(renderer.container);
    await sendReady(solWebView, "sol-runtime");
    expectLoading(renderer.container, true);
    expectIndicatorGate(renderer.container, true);
    await sendCatalog(solWebView, "sol-runtime");
    await sendMovingAverageAdded(solWebView, "sol-runtime", "study-2", "sol-ma");
    expectLoading(renderer.container, false);
    expectIndicatorGate(renderer.container, false);
    expectMovingAverageActive(renderer.container);
    await act(async () => renderer.unmount());
  });

  it("切数字格式档重建 host document，新文档带上新档位（价格轴分隔符，SIGLA-1084）", async () => {
    vi.mocked(ensureChartLibrary).mockResolvedValue(CHART_DIRECTORY);
    mockKvStore.getItem.mockResolvedValue(null);
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    const hostHtml = () =>
      mockFileSystem.documents.get(
        (getWebView(renderer.container).props.source as { uri: string }).uri,
      );
    await renderChart(renderer, "BTC", 5);
    await act(async () => Promise.resolve());
    expect(hostHtml()).toContain('window.__siglaNumberFormatting("1,234.56")');

    try {
      await act(async () => {
        setNumberFormat("1.234,56");
        await Promise.resolve();
      });
      await act(async () => Promise.resolve());
      expect(hostHtml()).toContain('window.__siglaNumberFormatting("1.234,56")');
    } finally {
      await act(async () => renderer.unmount());
      setNumberFormat("1,234.56");
    }
  });
});
