import { act, createElement, useImperativeHandle, type ReactNode, type Ref } from "react";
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
import { createRoot } from "test-renderer";
import { afterEach, expect, it, vi } from "vitest";

import {
  DEFAULT_MARKET_SELECTOR_PREFERENCES,
  setMarketSelectorMainTab,
  setMarketSelectorStrict,
} from "@sigla/market-selector";
import { outcomeRuntimeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime } from "@sigla/outcome/testing";
import { PerpsRuntimeProvider, useMarketMid } from "@sigla/perps";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import {
  ACTIVE_MARKET_DATA_DEMAND,
  asAddress,
  createInfoClient,
  NetworkConfig,
} from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";
import { SpotRuntimeProvider, useSpotBalanceList, useSpotValuationPx } from "@sigla/spot";

import { queryVisible } from "../../../__mocks__/swipePagerVisibility";
import { ReadIdentityContext } from "../../platform/auth/readIdentityContext";
import { AllMarketsScreen } from "./AllMarketsScreen";

vi.mock("expo-router/react-navigation", () => vi.importActual("@react-navigation/core"));

const scrollToOffset = vi.hoisted(() => vi.fn());
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.mock("react-native", () => ({
  AppState: {
    currentState: "active",
    addEventListener: () => ({ remove: () => undefined }),
  },
  Platform: { OS: "ios", select: (options: { ios?: unknown }) => options.ios },
  StyleSheet: { create: (value: unknown) => value },
  Linking: { openURL: vi.fn() },
  ScrollView: "ScrollView",
  TextInput: "TextInput",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
// 边界只用到 `useIsSheetOccludingScreen`；sheet 不是本文件的断言对象（Token List 的原生 sheet 只留空壳）。
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ navigate: vi.fn() }) }));
vi.mock("@lingui/react", () => ({
  Trans: ({ id, message }: { id: string; message?: string }) => message ?? id,
  useLingui: () => ({
    _: (message: { message?: string; id: string }) => message.message ?? message.id,
    i18n: { _: (message: { message?: string; id: string }) => message.message ?? message.id },
  }),
}));
// 本仓不用 flash-list 的官方 mock（它只给 jest 专用 jestSetup.js），假件自己写。
// 🔴 该假件**全量挂载 data**（不虚拟化），与官方 testing 文档「By default FlashList will mount
// all items in the test environment」同档——本文件断言的 WS 订阅生命周期因此仍由「屏挂没挂」
// 决定，而不是由「哪几行可见」决定，与换库前的 FlatList 假件口径一致。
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
  useChartDetailSheet: () => ({ controller: {}, open: vi.fn() }),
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
  useIsSheetOccludingScreen: () => false,
  Sheet: () => null,
  useSheet: () => ({
    present: async () => ({ status: "cancelled" }),
    confirm: () => undefined,
    cancel: () => undefined,
  }),
  ...(await vi.importActual("../../ui/primitives/skeleton/skeletonSlotKeys")),
  ...(await vi.importActual("../../ui/foundation/radius")),
  ...(await vi.importActual("../../ui/primitives/line-tabs/useLineTabsIndicator")),
  ...(await vi.importActual("../../ui/primitives/line-tabs/LineTabs")),
  // 横滑两件用真件：页的挂载窗口（选中页 ±1）与非选中页的 a11y 隐藏决定了哪些行可见。
  ...(await vi.importActual("../../ui/infra/swipe-pager/SwipePager")),
  ...(await vi.importActual("../../ui/infra/swipe-pager/useSwipeTabsPager")),
  Coin: "Coin",
  FlashList: ({
    data,
    renderItem,
    ref,
    ...props
  }: {
    ref: Ref<unknown>;
    data: readonly unknown[];
    renderItem: (input: { item: unknown }) => ReactNode;
  }) => {
    useImperativeHandle(ref, () => ({ scrollToOffset }));
    return createElement(
      "FlashList",
      props,
      data.map((item, index) => createElement("Row", { key: index }, renderItem({ item }))),
    );
  },
  MarketListEmpty: "MarketListEmpty",
  // 真 `Header` 把槽位翻成 expo-router `Stack.Screen` 的 options（`headerRight` 等）交给原生栏，测试树里不渲染；
  // 假件直接把 `right` 槽（All markets 的 `Strict ⌄` 入口）画进树，等价于原生栏渲染了 `headerRight`。
  Header: ({ right, sub }: { right: ReactNode; sub: ReactNode }) =>
    createElement("Header", null, right, sub),
  // 屏根容器只透传 testID 与子树（屏型作用域不是本文件的断言对象）。
  Screen: ({ testID, children }: { testID?: string; children: ReactNode }) =>
    createElement("Screen", { testID }, children),
  SearchField: "SearchField",
}));
vi.mock("../../ui/primitives/skeleton/Skeleton", () => ({
  Skeleton: "Skeleton",
  SkeletonBlocks: "SkeletonBlocks",
  skeletonSlotKeys: (prefix: string, count: number) =>
    Array.from({ length: count }, (_, index) => `${prefix}-${String(index)}`),
}));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "gold", text3: "gray", mutedForeground: "black" }),
}));
// 本文件钉 perp / spot 的需求生命周期；outcome universe 由它自己的 context 测试覆盖：outcome 走真 hook +
// 空 universe 的 fake runtime（独立 WS 替身，不混进本文件断言的 `sdk.activeKeys()`）。
const outcomeRuntimes = () => [bindRuntime(outcomeRuntimeSlot, createTestOutcomeRuntime())];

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
function SharedQuote() {
  return createElement("SharedQuote", { mid: useMarketMid("BTC", ACTIVE_MARKET_DATA_DEMAND) });
}

const btcMeta = { universe: [{ name: "BTC", szDecimals: 5, maxLeverage: 40 }], collateralToken: 0 };
const dexMeta = {
  universe: [{ name: "xyz:GOLD", szDecimals: 3, maxLeverage: 10 }],
  collateralToken: 0,
};
const address = asAddress("0x1111111111111111111111111111111111111111");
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
  setMarketSelectorStrict(DEFAULT_MARKET_SELECTOR_PREFERENCES.strict);
});

it("真实 tab 导航释放隐藏行情需求，返回恢复最新价格；其它公共消费者继续收到报价", async () => {
  vi.useFakeTimers();
  const requests: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: unknown, init?: RequestInit) => {
      const input = JSON.parse(String(init?.body)) as { type: string; dex?: string };
      requests.push(`${input.type}:${input.dex ?? ""}`);
      switch (input.type) {
        case "allPerpMetas":
          return Response.json([btcMeta, dexMeta]);
        case "perpDexs":
          return Response.json([null, { name: "xyz" }]);
        // 可发现 Perp Dex 由 annotation 推导（ADR-0142）：xyz 要有已归类资产才进列表。
        case "perpCategories":
          return Response.json([["xyz:GOLD", "commodities"]]);
        case "perpConciseAnnotations":
          return Response.json([]);
        case "spotMetaAndAssetCtxs":
          return Response.json([spotMeta, []]);
        // perp ctx 走 WS allDexsAssetCtxs（ADR-0152），`metaAndAssetCtxs` 一旦发出即落 default 抛错。
        default:
          throw new Error(`未设置 ${input.type}`);
      }
    }),
  );
  const sdk = new FakeSubscriptionClient();
  const network = new NetworkConfig(null);
  network.switchNetwork("testnet");
  const deps = {
    infoClient: createInfoClient(network),
    ...sdk.realtime(),
    network: "testnet" as const,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const nav = createNavigationContainerRef<{ AllMarkets: undefined; Trade: undefined }>();
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  const render = (shared: boolean) =>
    renderer.render(
      <QueryClientProvider client={query}>
        <RuntimeRegistryProvider create={outcomeRuntimes}>
          <PerpsRuntimeProvider deps={deps}>
            <SpotRuntimeProvider deps={deps}>
              {shared ? <SharedQuote /> : null}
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
    );
  const advance = async (ms = 50) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };
  try {
    await act(async () => render(false));
    await advance();
    expect(sdk.activeKeys()).toContain("allMids");
    expect(sdk.activeKeys()).toContain("allDexsAssetCtxs");
    const rows = () =>
      queryVisible(renderer.container, (node) => node.props.testID === "all-markets-row-BTC");
    const priceText = () =>
      queryVisible(
        renderer.container,
        (node) => node.props.testID === "all-markets-price-BTC",
      )[0]!.children.join("");
    expect(rows()).toHaveLength(1);
    await act(async () => nav.navigate("Trade"));
    await advance();
    // 🔒 ADR-0130 决策 3：失焦断的是**数据**，树照常挂着。两条断言缺一不可——
    // 只断前者会让「回到卸载门」这种改法照样绿。
    expect(sdk.activeKeys()).not.toContain("allMids");
    expect(sdk.activeKeys()).not.toContain("allDexsAssetCtxs");
    expect(rows()).toHaveLength(1);
    // 卸载门退役后不再有「存偏移 / 回屏恢复」这回事：列表自己就没动过。
    expect(scrollToOffset).not.toHaveBeenCalled();
    const hiddenRequests = requests.length;
    await advance(20_000);
    expect(requests).toHaveLength(hiddenRequests);
    await act(async () => nav.navigate("AllMarkets"));
    await advance();
    expect(sdk.activeKeys()).toContain("allMids");
    await act(async () => {
      sdk.push("allMids", {}, { mids: { BTC: "61234" } });
    });
    await advance();
    expect(priceText()).toContain("61,234");
    await act(async () => render(true));
    expect(sdk.activeKeys().filter((key) => key === "allMids")).toHaveLength(1);
    await act(async () => nav.navigate("Trade"));
    await advance();
    await act(async () => {
      sdk.push("allMids", {}, { mids: { BTC: "62345" } });
    });
    await advance();
    // 公共消费者（不在边界内）照收；常驻的市场行还在树上，但失焦期间不吃这一帧。
    expect(renderer.container.queryAll((node) => node.type === "SharedQuote")[0]!.props.mid).toBe(
      "62345",
    );
    expect(rows()).toHaveLength(1);
    expect(priceText()).toContain("61,234");
  } finally {
    await act(async () => renderer.unmount());
    query.clear();
  }
  expect(sdk.activeKeys()).toEqual([]);
});

function SharedBalance() {
  const { balances } = useSpotBalanceList(address, ACTIVE_MARKET_DATA_DEMAND);
  const getMarkPx = useSpotValuationPx(ACTIVE_MARKET_DATA_DEMAND);
  const balance = balances[0];
  return createElement("SharedBalance", {
    total: balance?.total.toFixed(),
    price: balance && getMarkPx(balance),
  });
}

it("Spot 隐藏释放 ctx 与轮询；同键账户消费者继续更新，返回接新快照", async () => {
  vi.useFakeTimers();
  // 偏好是共享 store：直接落在 Spot · 非 Strict（HYPE 不在 strict 名单）。
  setMarketSelectorMainTab("spot");
  setMarketSelectorStrict(false);
  const requests: string[] = [];
  const state = (total: string) => ({
    spotState: { balances: [{ coin: "HYPE", token: 150, total, hold: "0", entryNtl: "0" }] },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: unknown, init?: RequestInit) => {
      const input = JSON.parse(String(init?.body)) as { type: string; dex?: string };
      requests.push(input.type);
      if (input.type === "spotMetaAndAssetCtxs") return Response.json([spotMeta, []]);
      if (input.type === "allPerpMetas") return Response.json([btcMeta]);
      if (input.type === "perpDexs") return Response.json([null]);
      if (input.type === "perpCategories") return Response.json([]);
      if (input.type === "perpConciseAnnotations") return Response.json([]);
      if (input.type === "spotClearinghouseState") return Response.json(state("2").spotState);
      if (input.type === "allBorrowLendReserveStates") return Response.json([]);
      throw new Error(`未设置 ${input.type}`);
    }),
  );
  const sdk = new FakeSubscriptionClient();
  const network = new NetworkConfig(null);
  network.switchNetwork("testnet");
  const deps = {
    infoClient: createInfoClient(network),
    ...sdk.realtime(),
    network: "testnet" as const,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const nav = createNavigationContainerRef<{ AllMarkets: undefined; Trade: undefined }>();
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  const render = (shared: boolean) =>
    renderer.render(
      <QueryClientProvider client={query}>
        <RuntimeRegistryProvider create={outcomeRuntimes}>
          <PerpsRuntimeProvider deps={deps}>
            <SpotRuntimeProvider deps={deps}>
              <ReadIdentityContext
                value={{
                  status: "authenticated",
                  address,
                  loginMethod: "localWallet",
                  provenance: "live",
                }}
              >
                {shared ? <SharedBalance /> : null}
                <BaseNavigationContainer ref={nav}>
                  <Tabs.Navigator>
                    <Tabs.Screen name="AllMarkets" component={AllMarketsScreen} />
                    <Tabs.Screen name="Trade" component={Empty} />
                  </Tabs.Navigator>
                </BaseNavigationContainer>
              </ReadIdentityContext>
            </SpotRuntimeProvider>
          </PerpsRuntimeProvider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    );
  const advance = async (ms = 50) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };
  const push = async (price: string, total: string) => {
    await act(async () => {
      sdk.push("spotAssetCtxs", {}, [
        {
          coin: "@150",
          markPx: price,
          prevDayPx: "20",
          dayNtlVlm: "10000",
          circulatingSupply: "1000",
        },
      ]);
      sdk.push("spotState", { user: address }, state(total));
    });
    await advance();
  };
  const priceText = () =>
    queryVisible(
      renderer.container,
      (node) => node.props.testID === "all-markets-price-HYPE-USDC",
    )[0]!.children.join("");
  // 本用例钉 spot 行情帧与账户帧。perp 侧的 `allMids` / `allDexsAssetCtxs`（统一列表的 perp 行情源，
  // 以及横滑邻页的 perp 行）归上一个用例管，这里不数它们。
  const PERP_KEYS = new Set(["allMids", "allDexsAssetCtxs"]);
  const spotKeys = () => sdk.activeKeys().filter((key) => !PERP_KEYS.has(key));
  const spotRows = () =>
    queryVisible(renderer.container, (node) => node.props.testID === "all-markets-row-HYPE-USDC");
  try {
    await act(async () => render(false));
    await advance();
    // 统一列表的两行式行不显示余额（左下是成交额 / OI，spec §6）⇒ Markets 只订行情帧，不订账户帧。
    expect(spotKeys()).toEqual(["spotAssetCtxs"]);
    await push("25", "3");
    expect(priceText()).toBe("25.000");
    expect(spotRows()).toHaveLength(1);
    await act(async () => nav.navigate("Trade"));
    await advance();
    // 行情帧退订，但列表**没被卸载**。
    expect(sdk.activeKeys()).toEqual([]);
    expect(spotRows()).toHaveLength(1);
    expect(scrollToOffset).not.toHaveBeenCalled();
    const hiddenRequests = requests.length;
    await advance(120_000);
    expect(requests).toHaveLength(hiddenRequests);
    // 🔒 失焦不再擦 ctx 帧（SIGLA-700 翻案 `resetOnRelease`）：擦了就是把一张挂着的列表清空，
    // 回屏最多空等一帧（~15s）才重新长出来。
    expect(priceText()).toBe("25.000");
    await act(async () => nav.navigate("AllMarkets"));
    await advance();
    expect(spotKeys()).toEqual(["spotAssetCtxs"]);
    await push("30", "4");
    expect(priceText()).toBe("30.000");
    await act(async () => render(true));
    await advance();
    expect(spotKeys()).toHaveLength(2);
    await act(async () => nav.navigate("Trade"));
    await advance();
    await push("31", "5");
    const shared = renderer.container.queryAll((node) => node.type === "SharedBalance")[0]!;
    expect(shared.props.total).toBe("5");
    expect(shared.props.price).toBe("31");
    // 🔒 行常驻（不被卸载），且**失焦期间不吃推送**：屏上还是切走前那一帧。
    // 后半条要靠 per-consumer 展示闸——spot 的 ctx 切片走**共享 store**，只 gate 订阅
    // 不 gate 读的话，另一屏（这里的 `SharedBalance`）在展示就会把帧推给挂着的列表一起重渲。
    expect(spotRows()).toHaveLength(1);
    expect(priceText()).toBe("30.000");
  } finally {
    await act(async () => renderer.unmount());
    query.clear();
  }
  expect(sdk.activeKeys()).toEqual([]);
});
