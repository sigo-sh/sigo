import { act, createElement, type ReactNode } from "react";
// 测试导航壳直接取 `@react-navigation/core`：expo-router 58 的 fork 已不导出 `BaseNavigationContainer`
// 等组装件；屏代码的 `expo-router/react-navigation` 由下方 vi.mock 指到同一份 core，context 同源。
import {
  BaseNavigationContainer,
  createNavigationContainerRef,
  createNavigatorFactory,
  TabRouter,
  useNavigationBuilder,
} from "@react-navigation/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, expect, it, vi } from "vitest";

import {
  DEFAULT_MARKET_SELECTOR_PREFERENCES,
  marketSelectorPreferencesSnapshot,
  setMarketSelectorMainTab,
  setMarketSelectorSortPreset,
  setMarketSelectorStrict,
} from "@sigla/market-selector";
import { outcomeRuntimeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime } from "@sigla/outcome/testing";
import { PerpsRuntimeProvider, useToggleCoinFavorite } from "@sigla/perps";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createInfoClient, NetworkConfig } from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";
import { SpotRuntimeProvider } from "@sigla/spot";

import { queryVisible } from "../../../__mocks__/swipePagerVisibility";
import { nativeSheetFake, setSheetOccludingScreen } from "../../ui/testing";
import { AllMarketsScreen } from "./AllMarketsScreen";

vi.mock("expo-router/react-navigation", () => vi.importActual("@react-navigation/core"));

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  recordRecentMarket: vi.fn(),
  openDetail: vi.fn(),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.mock("react-native", () => ({
  AppState: {
    currentState: "active",
    addEventListener: () => ({ remove: () => undefined }),
  },
  Platform: { OS: "ios", select: (options: { ios?: unknown }) => options.ios },
  StyleSheet: { create: (value: unknown) => value },
  Keyboard: { dismiss: vi.fn() },
  Linking: { openURL: vi.fn() },
  TextInput: "TextInput",
  ScrollView: "ScrollView",
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
// 「最近」store 是包内模块单例、包根不导出快照读口：在包根边界接住 `recordRecentMarket`，其余取真身。
vi.mock("@sigla/market-selector", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/market-selector")>()),
  recordRecentMarket: mocks.recordRecentMarket,
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ navigate: mocks.navigate }) }));
vi.mock("@lingui/react", () => ({
  Trans: ({ id, message }: { id: string; message?: string }) => message ?? id,
  useLingui: () => ({
    _: (message: { message?: string; id: string }) => message.message ?? message.id,
    i18n: { _: (message: { message?: string; id: string }) => message.message ?? message.id },
  }),
}));
// 本文件钉 perp / spot 的实时链路，outcome 行由组件测试覆盖：outcome 走真 hook + 空 universe 的
// fake runtime（独立 WS 替身）。
const outcomeRuntimes = () => [bindRuntime(outcomeRuntimeSlot, createTestOutcomeRuntime())];
// 一级 tab 的指示条接线用真 hook（读 pager 每帧喂的分数 tab 位）。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../__mocks__/reanimatedMock")).createReanimatedMock({
    sharedValue: "ephemeral",
  }),
);
// 整屏一级 tab 是横滑 pager（SIGLA-869）：假 pager 只渲染子节点并接住 `setPage`。
vi.mock("react-native-pager-view", async () =>
  (await import("../../../__mocks__/pagerViewMock")).createPagerViewMock(),
);
// 币种详情 sheet（K 线 webview 等整条链）不在本屏测试面内：只断言「打开」被调用。
vi.mock("../trade/chart/ChartDetailSheet", () => ({
  useChartDetailSheet: () => ({ controller: {}, open: mocks.openDetail }),
  ChartDetailSheet: () => null,
}));
vi.mock("../../ui", async () => ({
  Icon: "Ionicons",
  // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
  ...(await vi.importActual<typeof import("../../ui/foundation/toneClass")>(
    "../../ui/foundation/toneClass",
  )),
  ...(await vi.importActual<typeof import("../../ui/trading/signed-text/SignedText")>(
    "../../ui/trading/signed-text/SignedText",
  )),
  ...(await vi.importActual("../../ui/primitives/skeleton/Skeleton")),
  ...(await vi.importActual("../../ui/primitives/sort-header/SortHeader")),
  ...(await vi.importActual("../../ui/patterns/skeleton-list/SkeletonList")),
  ...(await vi.importActual("../../ui/primitives/button/Button")),
  ...(await vi.importActual("../../ui/infra/sheet-presence/sheetPresence")),
  // Token List 是屏自持的原生 sheet（原生库为 `nativeSheetFake` 替身）。
  ...(await vi.importActual("../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../ui/infra/sheet/useSheet")),
  ...(await vi.importActual("../../ui/primitives/skeleton/skeletonSlotKeys")),
  ...(await vi.importActual("../../ui/foundation/radius")),
  ...(await vi.importActual("../../ui/primitives/line-tabs/useLineTabsIndicator")),
  ...(await vi.importActual("../../ui/primitives/line-tabs/LineTabs")),
  // 横滑两件用真件：页的挂载窗口（选中页 ±1）与非选中页的 a11y 隐藏决定了哪些行可见。
  ...(await vi.importActual("../../ui/infra/swipe-pager/SwipePager")),
  ...(await vi.importActual("../../ui/infra/swipe-pager/useSwipeTabsPager")),
  Coin: "Coin",
  // 本仓不用 flash-list 的官方 mock（它只给 jest 专用 jestSetup.js），假件自己写。
  FlashList: ({
    data,
    renderItem,
    keyExtractor,
    ListEmptyComponent,
    ref: _ref,
    ...props
  }: {
    ref: unknown;
    data: readonly unknown[];
    keyExtractor: (item: unknown) => string;
    ListEmptyComponent?: ReactNode;
    renderItem: (input: { item: unknown }) => ReactNode;
  }) =>
    createElement(
      "FlashList",
      props,
      data.length === 0
        ? ListEmptyComponent
        : data.map((item) =>
            createElement("Row", { key: keyExtractor(item) }, renderItem({ item })),
          ),
    ),
  MarketListEmpty: "MarketListEmpty",
  // 真 `Header` 把槽位翻成 expo-router `Stack.Screen` 的 options（`headerRight` 等）交给原生栏，测试树里不渲染；
  // 假件直接把 `right` 槽（All markets 的 `Strict ⌄` 入口）画进树，等价于原生栏渲染了 `headerRight`。
  Header: ({ right, sub }: { right: ReactNode; sub: ReactNode }) =>
    createElement("Header", null, right, sub),
  // 屏根容器只透传 testID 与子树（屏型作用域不是本文件的断言对象）。
  Screen: ({ testID, children }: { testID?: string; children: ReactNode }) =>
    createElement("Screen", { testID }, children),
  // Token List 单选的最小假件：每个选项一个可点行，testID 同真件（`${testID}-${value}`）。
  ChoiceSheet: ({
    options,
    onSelect,
    testID,
  }: {
    options: ReadonlyArray<{ value: string; label: string }>;
    onSelect: (value: string) => void;
    testID: string;
  }) =>
    createElement(
      "View",
      null,
      options.map((option) =>
        createElement("Pressable", {
          key: option.value,
          testID: `${testID}-${option.value}`,
          onPress: () => onSelect(option.value),
        }),
      ),
    ),
  // All markets 页没有搜索框（搜索归统一搜索页，SIGLA-2080）；只留给 picker 容器分支的占位。
  SearchField: "SearchField",
}));
vi.mock("../../ui/primitives/skeleton/Skeleton", () => ({
  Skeleton: "Skeleton",
  SkeletonBlocks: "SkeletonBlocks",
  skeletonSlotKeys: (prefix: string, count: number) =>
    Array.from({ length: count }, (_, index) => `${prefix}-${String(index)}`),
}));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({
    primary: "gold",
    text3: "gray",
    mutedForeground: "black",
    foreground: "black",
  }),
}));

function Navigator({ children }: { children: ReactNode }) {
  const { state, descriptors, NavigationContent } = useNavigationBuilder(TabRouter, { children });
  return (
    <NavigationContent>
      {state.routes.map((route) => (
        <div key={route.key}>{descriptors[route.key]!.render()}</div>
      ))}
    </NavigationContent>
  );
}
const Tabs = createNavigatorFactory(Navigator)();
function Empty() {
  return null;
}
function Favorite() {
  return createElement("Favorite", { onPress: useToggleCoinFavorite() });
}

const btcMeta = { universe: [{ name: "BTC", szDecimals: 5, maxLeverage: 40 }], collateralToken: 0 };
const dexMeta = {
  universe: [{ name: "xyz:GOLD", szDecimals: 3, maxLeverage: 10 }],
  collateralToken: 0,
};
const assetCtx = {
  markPx: "60000",
  prevDayPx: "59000",
  dayNtlVlm: "1000000",
  funding: "0",
  openInterest: "1",
  oraclePx: "60000",
};
const spotMeta = {
  universe: [{ name: "@150", index: 150, tokens: [150, 0] }],
  tokens: [
    { name: "USDC", index: 0, szDecimals: 8, weiDecimals: 8, tokenId: "0xusdc", isCanonical: true },
    {
      name: "HYPE",
      index: 150,
      szDecimals: 2,
      weiDecimals: 8,
      tokenId: "0xhype",
      isCanonical: false,
    },
  ],
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  // 偏好 store 是模块单例：复位成首次默认，免得串到别的用例。
  setMarketSelectorMainTab(DEFAULT_MARKET_SELECTOR_PREFERENCES.mainTab);
  setMarketSelectorSortPreset(DEFAULT_MARKET_SELECTOR_PREFERENCES.sortPreset);
  setMarketSelectorStrict(DEFAULT_MARKET_SELECTOR_PREFERENCES.strict);
});

it("真实 All markets 页：分类 tab / 排序预设 / 收藏；sheet 遮挡不画报价；选中进详情并记最近；偏好与 picker 共享", async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: unknown, init?: RequestInit) => {
      const input = JSON.parse(String(init?.body)) as { type: string; dex?: string };
      if (input.type === "allPerpMetas") return Response.json([btcMeta, dexMeta]);
      if (input.type === "perpDexs") return Response.json([null, { name: "xyz" }]);
      // 可发现 Perp Dex 由 annotation 推导（ADR-0142）：xyz 要有已归类资产才进列表。
      if (input.type === "perpCategories") return Response.json([["xyz:GOLD", "commodities"]]);
      if (input.type === "perpConciseAnnotations") return Response.json([]);
      if (input.type === "spotMetaAndAssetCtxs") return Response.json([spotMeta, []]);
      throw new Error(`未设置 ${input.type}`);
    }),
  );
  const sdk = new FakeSubscriptionClient();
  // mainnet：Strict 默认开，HIP-3 在 All 里只在 mainnet 可见（ADR-0143）；perps 按 runtime 网络判。
  const network = new NetworkConfig(null);
  network.switchNetwork("mainnet");
  const deps = {
    infoClient: createInfoClient(network),
    ...sdk.realtime(),
    network: "mainnet" as const,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const nav = createNavigationContainerRef<{ AllMarkets: undefined; Trade: undefined }>();
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  // 只看可见页：横滑下选中页 ±1 同时在场，同一行在相邻页里各有一份。
  const byId = (id: string): TestInstance =>
    queryVisible(
      renderer.container,
      (node) => typeof node.type === "string" && node.props.testID === id,
    )[0]!;
  const textOf = (node: TestInstance | string): string =>
    typeof node === "string" ? node : node.children.map(textOf).join("");
  const advance = async (ms = 50) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };
  const rows = () =>
    queryVisible(
      renderer.container,
      (node) =>
        node.type === "Pressable" &&
        typeof node.props.testID === "string" &&
        node.props.testID.startsWith("all-markets-row-"),
    ).map((row) => String(row.props.testID).replace("all-markets-row-", ""));
  const press = async (id: string) => {
    await act(async () => byId(id).props.onPress());
  };
  // 导航栏右槽 `Strict ⌄` → 屏自持的 Token List sheet → 选一项：写共享偏好并关 sheet。
  const chooseTokenList = async (option: "strict" | "all") => {
    const tokenList = nativeSheetFake.sheet("all-markets-token-list-native-sheet");
    await press("all-markets-strict-menu");
    expect(tokenList.mounted).toBe(true);
    await press(`all-markets-token-list-${option}`);
    expect(tokenList.mounted).toBe(false);
  };
  try {
    await act(async () =>
      renderer.render(
        <QueryClientProvider client={query}>
          <RuntimeRegistryProvider create={outcomeRuntimes}>
            <PerpsRuntimeProvider deps={deps}>
              <SpotRuntimeProvider deps={deps}>
                <Favorite />
                <BaseNavigationContainer ref={nav}>
                  <Tabs.Navigator>
                    <Tabs.Screen name="AllMarkets" component={AllMarketsScreen} />
                    <Tabs.Screen name="Trade" component={Empty} />
                  </Tabs.Navigator>
                </BaseNavigationContainer>
              </SpotRuntimeProvider>
            </PerpsRuntimeProvider>
          </RuntimeRegistryProvider>
        </QueryClientProvider>,
      ),
    );
    await advance();
    // perp ctx 走 WS allDexsAssetCtxs 单订阅（ADR-0152），按 dex 名 + 下标对齐 allPerpMetas。
    await act(async () =>
      sdk.push("allDexsAssetCtxs", undefined, {
        ctxs: [
          ["", [assetCtx]],
          ["xyz", [{ ...assetCtx, markPx: "2000" }]],
        ],
      }),
    );
    await advance();
    // 页内无搜索框（搜索归统一搜索页，其断言在统一搜索的测试里）；默认 All + volume，HIP-3 可发现 dex 的行也在。
    expect(byId("all-markets-search")).toBeUndefined();
    expect(rows()).toEqual(["BTC", "xyz:GOLD"]);
    // HIP-3 行带 dex 徽章。
    expect(textOf(byId("all-markets-dex-xyz:GOLD"))).toBe("xyz");

    // 类别 tab 互斥：主 dex 进 Crypto，GOLD 进 TradFi · Commodities。
    await press("all-markets-tab-crypto");
    expect(rows()).toEqual(["BTC"]);
    await press("all-markets-tab-tradfi");
    expect(rows()).toEqual(["xyz:GOLD"]);
    expect(byId("all-markets-subtab-tradfi-commodities")).toBeDefined();

    // 收藏（经 perps 收藏集写入）→ Favorites tab 只剩 BTC。
    await act(async () =>
      renderer.container.queryAll((node) => node.type === "Favorite")[0]!.props.onPress("BTC"),
    );
    await press("all-markets-tab-favorites");
    expect(rows()).toEqual(["BTC"]);

    // 原「全局搜索态 / 搜索词跨 tab 保留 / 清除 ×」三段断言随页内搜索框一起删除（All markets 页无搜索框）。
    // 页常驻（ADR-0130）：切走再回来，当前一级 tab 与列表都还在。
    await act(async () => nav.navigate("Trade"));
    await advance();
    await act(async () => nav.navigate("AllMarkets"));
    await advance();
    expect(rows()).toEqual(["BTC"]);

    // 选中 perp = 写交易目标 + 打开本屏持有的币种详情 sheet（SIGLA-2082），不再 push Chart 屏。
    await press("all-markets-row-BTC");
    expect(mocks.openDetail).toHaveBeenCalledOnce();
    expect(mocks.navigate).not.toHaveBeenCalledWith("/chart");
    // All markets 是搜索的延伸：打开的市场同样进统一搜索的「最近」。
    expect(mocks.recordRecentMarket.mock.calls).toEqual([["perp:BTC"]]);

    // Spot tab：HYPE 不在 strict 名单，关掉 Strict 才出现。
    await press("all-markets-tab-spot");
    expect(rows()).toEqual([]);
    await chooseTokenList("all");
    expect(rows()).toEqual(["HYPE-USDC"]);
    await act(async () =>
      sdk.push("spotAssetCtxs", {}, [
        {
          coin: "@150",
          markPx: "25",
          prevDayPx: "20",
          dayNtlVlm: "10000",
          circulatingSupply: "1000",
        },
      ]),
    );
    await advance();
    expect(textOf(byId("all-markets-price-HYPE-USDC"))).toBe("25.000");
    // 偏好写的是共享 store：picker sheet 下次打开也在 Spot · 非 Strict。
    expect(marketSelectorPreferencesSnapshot()).toMatchObject({
      mainTab: "spot",
      strict: false,
    });
    // Strict 是全局单一值：回 All tab 开关同为 All，非 Strict spot 也跟着进 All（ADR-0143）。
    await press("all-markets-tab-all");
    expect(textOf(byId("all-markets-strict-menu"))).toContain("All tokens");
    expect(rows()).toContain("HYPE-USDC");
    await chooseTokenList("strict");
    expect(rows()).not.toContain("HYPE-USDC");

    // 半高 sheet 开着不算遮挡（ADR-0148）：背后页面看得见，报价照常画。
    // 拿屏自持的 Token List 当这只半高 sheet（此时在 All tab，有 Strict 入口）。
    const tokenList = nativeSheetFake.sheet("all-markets-token-list-native-sheet");
    await press("all-markets-strict-menu");
    expect(tokenList.mounted).toBe(true);
    await act(async () => sdk.push("allMids", {}, { mids: { BTC: "61234" } }));
    await advance();
    expect(textOf(byId("all-markets-price-BTC"))).toContain("61,234");
    // 盖满 ⇒ `display:false`：订阅照旧，但不画到屏上（ADR-0115 两根轴）；揭开即补最新快照。
    // 直接写遮挡位（替身 sheet 的位置判据另有 Sheet 单测覆盖）。
    await act(async () => setSheetOccludingScreen(true));
    await act(async () => sdk.push("allMids", {}, { mids: { BTC: "62000" } }));
    await advance();
    expect(textOf(byId("all-markets-price-BTC"))).toContain("61,234");
    expect(sdk.activeKeys()).toContain("allMids");
    await act(async () => setSheetOccludingScreen(false));
    await act(async () => tokenList.userDismiss());
    await advance();
    expect(textOf(byId("all-markets-price-BTC"))).toContain("62,000");
  } finally {
    await act(async () => renderer.unmount());
    query.clear();
  }
  expect(sdk.activeKeys()).toEqual([]);
});
