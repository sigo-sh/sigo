// SIGLA-545：OHLC 读数行整链路——WebView 经 candle bridge 拿到的每一根同时进读数缓存，
// crosshair 消息逐 bar 跟随、松手回落最新，切周期不残留上一周期读数。
import { act } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Candle } from "@sigla/shared-kernel";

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

const CHART_DIRECTORY = { uri: "file:///chart/" } as Awaited<ReturnType<typeof ensureChartLibrary>>;
const MINUTE_MS = 60_000;
const FIRST_BAR_MS = 1_700_000_000_000;
const SECOND_BAR_MS = FIRST_BAR_MS + 15 * MINUTE_MS;
const THIRD_BAR_MS = FIRST_BAR_MS + 30 * MINUTE_MS;

const i18n = setupI18n({ locale: "en-US", messages: { "en-US": {} } });

function candle(t: number, close: string, interval: Candle["i"] = "15m"): Candle {
  return {
    t,
    T: t + 15 * MINUTE_MS - 1,
    s: "ETH",
    i: interval,
    o: "2500",
    c: close,
    h: "2600",
    l: "2400",
    v: "12",
    n: 5,
  };
}

function getWebView(container: TestInstance): TestInstance {
  const webView = container.queryAll((element) => element.type === "WebView")[0];
  if (webView === undefined) throw new Error("Chart WebView was not mounted");
  return webView;
}

function readBridgeSession(hostUri: string): string {
  const html = mockFileSystem.documents.get(hostUri);
  const session = html?.match(/bridgeSession":"([^"]+)/)?.[1];
  if (session === undefined) throw new Error(`Missing bridge session for ${hostUri}`);
  return session;
}

function sessionFor(webView: TestInstance): string {
  return readBridgeSession((webView.props.source as { uri: string }).uri);
}

function readoutText(container: TestInstance, testID: string): string {
  const match = container.queryAll((element) => element.props.testID === testID)[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match.children.join("");
}

async function sendMessage(
  webView: TestInstance,
  message: Readonly<Record<string, unknown>>,
): Promise<void> {
  await act(async () => {
    webView.props.onMessage({ nativeEvent: { data: JSON.stringify(message) } });
    await Promise.resolve();
  });
}

/** 模拟 WebView 内的 datafeed 拉历史：bridge 回填的这批 candle 同时进读数缓存。 */
async function deliverSnapshot(
  webView: TestInstance,
  candles: ReadonlyArray<Candle>,
): Promise<void> {
  candleFeed.getCandleSnapshot.mockResolvedValueOnce(candles);
  await sendMessage(webView, {
    tag: "HL_CANDLE_BRIDGE",
    session: sessionFor(webView),
    kind: "snapshot",
    requestId: `snapshot:${String(candles.length)}:${String(candles[0]?.t ?? 0)}`,
    request: { coin: "ETH", interval: candles[0]?.i ?? "15m", startTime: 0 },
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function sendCrosshair(webView: TestInstance, time: number | null): Promise<void> {
  await sendMessage(webView, {
    tag: "TV",
    type: "chart-crosshair",
    session: sessionFor(webView),
    runtime: `${sessionFor(webView)}:runtime`,
    time,
  });
}

async function renderChart(renderer: ReturnType<typeof createRoot>): Promise<void> {
  await act(async () => {
    renderer.render(
      <I18nProvider i18n={i18n}>
        <KlineChart candleFeed={candleFeed} market={fakePerpChartMarket("ETH", 4)} />
      </I18nProvider>,
    );
    await Promise.resolve();
  });
}

describe("KlineChart OHLC 读数行", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockKvStore.getItem.mockResolvedValue(null);
    mockFileSystem.documents.clear();
    mockWebView.injectedScripts.length = 0;
    vi.mocked(ensureChartLibrary).mockResolvedValue(CHART_DIRECTORY);
    vi.mocked(writeDatafeedBundle).mockResolvedValue();
  });

  it("host document 装上 crosshair 观察器", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await renderChart(renderer);
    const hostUri = (getWebView(renderer.container).props.source as { uri: string }).uri;

    const html = mockFileSystem.documents.get(hostUri) ?? "";
    expect(html).toContain("installReadoutObservers(w, w.activeChart())");
    expect(html).toContain('post("TV", "chart-crosshair"');
  });

  it("默认最新一根 → crosshair 逐 bar 跟随 → 松手回落最新", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await renderChart(renderer);
    const webView = getWebView(renderer.container);

    expect(readoutText(renderer.container, "chart-ohlc-c")).toBe("—");

    await deliverSnapshot(webView, [
      candle(FIRST_BAR_MS, "2501"),
      candle(SECOND_BAR_MS, "2502"),
      candle(THIRD_BAR_MS, "2503"),
    ]);
    expect(readoutText(renderer.container, "chart-ohlc-c")).toBe("2,503.0");
    expect(readoutText(renderer.container, "chart-ohlc-volume")).toBe("12");

    // TradingView 的 crosshair 时间坐标是 UNIX 秒；落点取中间那根，
    // 漏掉秒→毫秒换算会退回首根，用首根当落点分辨不出这个 bug。
    await sendCrosshair(webView, SECOND_BAR_MS / 1000);
    expect(readoutText(renderer.container, "chart-ohlc-c")).toBe("2,502.0");

    await sendCrosshair(webView, null);
    expect(readoutText(renderer.container, "chart-ohlc-c")).toBe("2,503.0");
  });

  it("切周期后读数重建，不残留上一周期的值", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await renderChart(renderer);
    const webView = getWebView(renderer.container);
    await deliverSnapshot(webView, [candle(FIRST_BAR_MS, "2501")]);
    expect(readoutText(renderer.container, "chart-ohlc-c")).toBe("2,501.0");

    const hourTab = renderer.container.queryAll(
      (element) => element.props.accessibilityLabel === "1h",
    )[0];
    if (hourTab === undefined) throw new Error("Missing 1h interval tab");
    await act(async () => {
      hourTab.props.onPress();
      await Promise.resolve();
    });

    expect(readoutText(renderer.container, "chart-ohlc-c")).toBe("—");

    await deliverSnapshot(webView, [candle(FIRST_BAR_MS, "2777", "1h")]);
    expect(readoutText(renderer.container, "chart-ohlc-c")).toBe("2,777.0");
  });

  it("补线只通过当前 host 的时间消息投影为平 OHLC 与零量，历史读数保持原始值", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await renderChart(renderer);
    const webView = getWebView(renderer.container);
    await deliverSnapshot(webView, [candle(FIRST_BAR_MS, "2501")]);
    const envelope = {
      tag: "TV",
      session: sessionFor(webView),
      runtime: `${sessionFor(webView)}:runtime`,
    };
    await sendMessage(webView, { ...envelope, type: "chart-ready" });
    const trailing = {
      ...envelope,
      type: "chart-trailing-bar",
      time: THIRD_BAR_MS,
      interval: "15m",
    };
    await sendMessage(webView, { ...trailing, session: "obsolete-host" });
    expect(readoutText(renderer.container, "chart-ohlc-volume")).toBe("12");
    await sendMessage(webView, trailing);
    expect(readoutText(renderer.container, "chart-ohlc-o")).toBe("2,501.0");
    expect(readoutText(renderer.container, "chart-ohlc-h")).toBe("2,501.0");
    expect(readoutText(renderer.container, "chart-ohlc-l")).toBe("2,501.0");
    expect(readoutText(renderer.container, "chart-ohlc-c")).toBe("2,501.0");
    expect(readoutText(renderer.container, "chart-ohlc-volume")).toBe("0");
    await sendCrosshair(webView, THIRD_BAR_MS / 1000);
    expect(readoutText(renderer.container, "chart-ohlc-volume")).toBe("0");
    await sendCrosshair(webView, FIRST_BAR_MS / 1000);
    expect(readoutText(renderer.container, "chart-ohlc-o")).toBe("2,500.0");
    expect(readoutText(renderer.container, "chart-ohlc-volume")).toBe("12");
  });
});
