import { act } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ensureChartLibrary, writeDatafeedBundle } from "../chartLibrary";
import { KlineChart } from "../KlineChart";
import { fakePerpChartMarket } from "./klineChartTestMarket";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const candleFeed = {
  getCandleSnapshot: vi.fn(),
  subscribeCandles: vi.fn(() => vi.fn()),
};
const mockFileSystem = vi.hoisted(() => ({ documents: new Map<string, string>() }));
const mockWebView = vi.hoisted(() => ({
  injections: [] as Array<{ readonly label: string; readonly script: string }>,
}));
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
    WebView: forwardRef(function MockWebView(props: { readonly accessibilityLabel?: string }, ref) {
      useImperativeHandle(ref, () => ({
        injectJavaScript: (script: string) => {
          mockWebView.injections.push({ label: String(props.accessibilityLabel), script });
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

function findHostComponents(container: TestInstance, type: string): ReadonlyArray<TestInstance> {
  return container.queryAll((element) => element.type === type);
}

function readBridgeSession(hostUri: string): string {
  const html = mockFileSystem.documents.get(hostUri);
  const session = html?.match(/bridgeSession":"([^"]+)/)?.[1];
  if (session === undefined) throw new Error(`Missing bridge session for ${hostUri}`);
  return session;
}

const i18n = setupI18n({ locale: "en-US", messages: { "en-US": {} } });

describe("KlineChart drawing runtime", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFileSystem.documents.clear();
    mockWebView.injections.length = 0;
    vi.mocked(writeDatafeedBundle).mockResolvedValue();
  });

  it("ETH 的迟到 drawing restore 不会注入已切换的 SOL WebView", async () => {
    const chartDirectory = { uri: "file:///chart/" } as Awaited<
      ReturnType<typeof ensureChartLibrary>
    >;
    const ethStorageRead = createDeferred<string | null>();
    vi.mocked(ensureChartLibrary).mockResolvedValue(chartDirectory);
    mockKvStore.getItem.mockImplementation((key: string) => {
      if (key.includes("chart-preferences")) return Promise.resolve(null);
      if (key.includes(":perp:ETH")) return ethStorageRead.promise;
      return Promise.resolve(null);
    });

    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => {
      renderer.render(
        <I18nProvider i18n={i18n}>
          <KlineChart candleFeed={candleFeed} market={fakePerpChartMarket("ETH", 4)} />
        </I18nProvider>,
      );
      await Promise.resolve();
    });
    const ethWebView = findHostComponents(renderer.container, "WebView")[0];
    if (ethWebView === undefined) throw new Error("ETH WebView was not mounted");
    const ethSession = readBridgeSession((ethWebView.props.source as { uri: string }).uri);
    await act(async () =>
      ethWebView.props.onMessage({
        nativeEvent: {
          data: JSON.stringify({
            tag: "TV",
            type: "chart-ready",
            session: ethSession,
            runtime: "eth-runtime",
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
            type: "chart-ready",
            session: solSession,
            runtime: "sol-runtime",
          }),
        },
      }),
    );
    await vi.waitFor(() =>
      expect(
        mockWebView.injections.filter(({ script }) => script.includes('"type":"restore"')),
      ).toHaveLength(1),
    );

    ethStorageRead.resolve(
      JSON.stringify({
        version: 2,
        market: { network: "testnet", kind: "perp", identifier: "ETH" },
        drawings: {
          sources: [
            ["eth-late", { id: "eth-late", ownerSource: "ETH", state: { name: "Trend Line" } }],
          ],
          groups: [],
        },
      }),
    );
    await ethStorageRead.promise;
    await act(async () => Promise.resolve());

    const drawingRestores = mockWebView.injections.filter(({ script }) =>
      script.includes('"type":"restore"'),
    );
    expect(drawingRestores).toHaveLength(1);
    expect(drawingRestores[0]).toMatchObject({ label: "Chart: SOL" });
    expect(drawingRestores[0]?.script).not.toContain("eth-late");
    expect(mockKvStore.getItem).toHaveBeenCalledWith(expect.stringContaining(":perp:ETH"));
    expect(mockKvStore.getItem).toHaveBeenCalledWith(expect.stringContaining(":perp:SOL"));
    await act(async () => renderer.unmount());
  });
});
