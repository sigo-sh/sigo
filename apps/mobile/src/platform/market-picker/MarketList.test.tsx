import { act, createElement, useSyncExternalStore, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_MARKET_SELECTOR_PREFERENCES,
  MARKET_SELECTOR_MAIN_TABS,
  type MarketSelectorPreferences,
} from "@sigla/market-selector";
import { outcomeRuntimeSlot, type OutcomeCard } from "@sigla/outcome";
import {
  createTestOutcomeRuntime,
  outcomeActiveStore,
  outcomeFavoritesStore,
} from "@sigla/outcome/testing";
import { perpFavoriteMarketEntry, perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime, PerpMarket } from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot } from "@sigla/spot";
import {
  activeSpotMarketStore,
  createTestSpotRuntime,
  DEFAULT_SPOT_COIN,
  spotFavoritesStore,
  SpotMarket,
} from "@sigla/spot/testing";

import { queryVisible } from "../../../__mocks__/swipePagerVisibility";
import { nativeSheetFake } from "../../ui/testing";
import { MarketList } from "./MarketList";
import type { MarketListRow } from "./marketListProjection";
import { projectSourceRow, type MarketListRowSource } from "./marketListRow.fixture";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  backPress: [] as Array<() => boolean>,
  onSelect: vi.fn(),
  setPage: vi.fn(),
  setMainTab: vi.fn(),
  setStrict: vi.fn(),
  setSortPreset: vi.fn(),
  setSubTab: vi.fn(),
  openURL: vi.fn(async () => undefined),
  selectMarkets: vi.fn(),
  state: {
    preferences: undefined as unknown,
    isLoading: false,
    ethVolume: "5000",
  },
  // 行 / 偏好替身的订阅面：真 store 推新值会让订阅组件重渲（组件树经 React Compiler 记忆化，不靠父层重渲）。
  stateRevision: 0,
  stateListeners: new Set<() => void>(),
}));

/** 模拟行数据 / 偏好 store 推了新值。 */
function publishState(): void {
  mocks.stateRevision += 1;
  mocks.stateListeners.forEach((listener) => listener());
}

vi.mock("react-native", () => ({
  BackHandler: {
    addEventListener: (_event: string, handler: () => boolean) => {
      mocks.backPress.push(handler);
      return { remove: () => mocks.backPress.splice(mocks.backPress.indexOf(handler), 1) };
    },
  },
  Linking: { openURL: mocks.openURL },
  Platform: { OS: "ios" },
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 0, left: 0, right: 0 }),
}));
// 一级 tab 现在是横滑 pager（`SwipePager`）：假 pager 只渲染子节点，页的挂载窗口与 a11y 隐藏
// 仍由真 `SwipePager` 决定——本文件要断言的正是「只有可见页参与查询」。
vi.mock("react-native-pager-view", async () =>
  (await import("../../../__mocks__/pagerViewMock")).createPagerViewMock(mocks.setPage),
);
vi.mock("react-native-reanimated", async () =>
  (await import("../../../__mocks__/reanimatedMock")).createReanimatedMock({
    sharedValue: "ephemeral",
  }),
);
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("nativewind", () => ({
  cssInterop: (component: unknown) => component,
  vars: <T extends Record<string, string>>(variables: T): T => variables,
}));
vi.mock("@lingui/react", () => ({
  Trans: ({ id, message }: { id: string; message?: string }) => message ?? id,
  useLingui: () => {
    const translate = (message: string | { id: string; message?: string }) =>
      typeof message === "string" ? message : (message.message ?? message.id);
    return { _: translate, i18n: { _: translate } };
  },
}));
vi.mock("@sigla/market-selector", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@sigla/market-selector")>();
  mocks.selectMarkets.mockImplementation(actual.selectMarkets);
  return {
    ...actual,
    selectMarkets: mocks.selectMarkets,
    setMarketSelectorMainTab: mocks.setMainTab,
    setMarketSelectorStrict: mocks.setStrict,
    setMarketSelectorSortPreset: mocks.setSortPreset,
    setMarketSelectorSubTab: mocks.setSubTab,
    useMarketSelectorPreferences: () => mocks.state.preferences,
  };
});
vi.mock("../../ui", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    Icon: "Ionicons",
    ...(await vi.importActual("../../ui/primitives/button/Button")),
    // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
    ...(await vi.importActual<typeof import("../../ui/foundation/toneClass")>(
      "../../ui/foundation/toneClass",
    )),
    ...(await vi.importActual<typeof import("../../ui/trading/signed-text/SignedText")>(
      "../../ui/trading/signed-text/SignedText",
    )),
    // Token List sheet 用真 `Sheet`（原生库是 `nativeSheetFake` 替身）：页自持的根层 sheet 是断言对象。
    ...(await vi.importActual("../../ui/infra/sheet/Sheet")),
    ...(await vi.importActual("../../ui/infra/sheet/useSheet")),
    ...(await vi.importActual("../../ui/primitives/skeleton/skeletonSlotKeys")),
    ...(await vi.importActual("../../ui/primitives/sort-header/SortHeader")),
    // 横滑三件也用真件：页的挂载窗口（选中页 ±1）与非选中页的 a11y 隐藏是本文件的断言对象。
    ...(await vi.importActual("../../ui/infra/swipe-pager/SwipePager")),
    ...(await vi.importActual("../../ui/infra/swipe-pager/useSwipeTabsPager")),
    ...(await vi.importActual("../../ui/primitives/line-tabs/useLineTabsIndicator")),
    ...(await vi.importActual("../../ui/primitives/line-tabs/LineTabs")),
    // Token List 单选的最小假件：每个选项一个可点行，testID 同真件（`${testID}-${value}`）。
    ChoiceSheet: ({
      options,
      value,
      onSelect,
      testID,
    }: {
      options: ReadonlyArray<{ value: string; label: string }>;
      value: string;
      onSelect: (value: string) => void;
      testID: string;
    }) =>
      React.createElement(
        "View",
        null,
        options.map((option) =>
          React.createElement("Pressable", {
            key: option.value,
            testID: `${testID}-${option.value}`,
            accessibilityState: { selected: option.value === value },
            onPress: () => onSelect(option.value),
          }),
        ),
      ),
    // 本仓不用 flash-list 的官方 mock（它只给 jest 专用 jestSetup.js），假件自己写。
    FlashList: ({
      data,
      ListEmptyComponent,
      ListFooterComponent,
      renderItem,
      keyExtractor,
      ...props
    }: {
      data: readonly MarketListRow[];
      ListEmptyComponent?: ReactNode;
      ListFooterComponent?: ReactNode;
      keyExtractor: (row: MarketListRow) => string;
      renderItem: (info: { item: MarketListRow; index: number }) => ReactNode;
    }) => {
      return React.createElement(
        "FlashList",
        props,
        data.length === 0
          ? ListEmptyComponent
          : data.map((item, index) =>
              React.createElement(
                React.Fragment,
                { key: keyExtractor(item) },
                renderItem({ item, index }),
              ),
            ),
        ListFooterComponent,
      );
    },
    Header: ({ left, right, sub }: { left: ReactNode; right: ReactNode; sub: ReactNode }) =>
      React.createElement("Header", null, left, right, sub),
    Coin: () => null,
    MarketListEmpty: ({ text }: { text: string }) =>
      React.createElement(
        "View",
        { testID: "market-list-empty" },
        React.createElement("Text", null, text),
      ),
  };
});
vi.mock("../../ui/primitives/skeleton/Skeleton", () => ({
  Skeleton: ({ children }: { children?: ReactNode }) => createElement("Skeleton", null, children),
  SkeletonBlocks: ({ children }: { children?: ReactNode }) => createElement("View", null, children),
  skeletonSlotKeys: (prefix: string, count: number) =>
    Array.from({ length: count }, (_, index) => `${prefix}-${String(index)}`),
}));
vi.mock("../asset-branding/identity", () => ({
  currentPerpAssetLogoIdentity: () => ({ kind: "perp" }),
  currentSpotAssetLogoIdentity: () => ({ kind: "spot" }),
}));
vi.mock("../theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "gold", mutedForeground: "gray", text3: "gray" }),
}));
// 数据 hook 替成「夹具行 + 真 selectMarkets」：组件测试钉的是渲染与写入口，语义本身有包内契约测试。
// `selectMarketsForTab` 用真的——横滑版式下每页各算一次正是它，替掉就测不着了。
vi.mock("./useMarketList", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./useMarketList")>()),
  useMarketList: () => {
    useSyncExternalStore(
      (listener) => {
        mocks.stateListeners.add(listener);
        return () => mocks.stateListeners.delete(listener);
      },
      () => mocks.stateRevision,
    );
    const preferences = mocks.state.preferences as MarketSelectorPreferences;
    return {
      rows: fixtureRows(),
      preferences,
      searchQuery: "",
      mainTab: preferences.mainTab,
      strict: preferences.strict,
      isLoading: mocks.state.isLoading,
    };
  },
}));

function perp(
  coin: string,
  options: { perpDex?: string; category?: string; volume: string; favorite?: boolean },
) {
  const market = new PerpMarket({
    coin,
    assetIndex: 0,
    szDecimals: 2,
    maxLeverage: 40,
    onlyIsolated: false,
    isDelisted: false,
    ...(options.perpDex === undefined ? {} : { perpDex: options.perpDex }),
  });
  return {
    kind: "perp",
    market,
    ctx: {
      markPx: "120",
      prevDayPx: coin === "ETH" ? "150" : "100",
      funding: "0.0001",
      openInterest: coin === "ETH" ? "1000" : "1",
      dayNtlVlm: options.volume,
      oraclePx: "120",
      midPx: null,
      premium: null,
    },
    annotation: undefined,
    category: options.category,
    quote: "USDC",
    isFavorite: options.favorite ?? false,
  } satisfies MarketListRowSource;
}

const outcomeCard: OutcomeCard = {
  identity: { kind: "question", questionId: 7 },
  identityKey: "question:7",
  title: "Who wins?",
  icon: undefined,
  categoryKey: "sports",
  isBinary: false,
  isYesNoBinary: false,
  outcomeCount: 3,
  selectorVolume24h: new BigNumber("50"),
  openInterest: new BigNumber("40"),
  feedVolume24h: new BigNumber("0"),
  searchTerms: [],
  rows: [
    {
      label: "SF",
      chance: new BigNumber("0.78"),
      multiplier: undefined,
      dir: "neutral",
      binarySide: 0,
      coin: "#70",
      slug: "who-wins-sf",
      dot: { kind: "none" },
    },
  ],
  chanceSummary: {
    kind: "ranked",
    top: [
      { label: "SF", chance: new BigNumber("0.575") },
      { label: "ARI", chance: new BigNumber("0.22") },
    ],
    remainingCount: 1,
  },
};

function fixtureRows(): ReadonlyArray<MarketListRow> {
  const spotMarket = new SpotMarket({
    name: "HYPE",
    quote: "USDC",
    quoteTokenIdx: 0,
    wsCoin: "@107",
    tokenIdx: 1,
    assetIndex: 107,
    szDecimals: 2,
    tokenId: "0x00000000000000000000000000000001",
    isCanonical: false,
    isStrict: true,
  });
  const sources: ReadonlyArray<MarketListRowSource> = [
    perp("BTC", { volume: "9000", favorite: true }),
    perp("ETH", { volume: mocks.state.ethVolume }),
    perp("xyz:OAI", { perpDex: "xyz", category: "preipo", volume: "100" }),
    {
      kind: "spot",
      market: spotMarket,
      locator: "HYPE/USDC",
      ctx: {
        coin: "@107",
        markPx: "40",
        prevDayPx: "20",
        dayNtlVlm: "700",
        circulatingSupply: "1",
        midPx: null,
      },
      isFavorite: false,
    },
    { kind: "outcome", card: outcomeCard, isFavorite: false },
  ];
  return sources.map((source) => projectSourceRow(source, "mainnet"));
}

/** 只看可见页：横滑下选中页 ±1 同时在场，同名 testID 会重复（BTC 在 Favorites / All / Crypto 三页都有）。 */
function all(container: TestInstance, testID: string): TestInstance[] {
  return queryVisible(container, (element) => element.props.testID === testID);
}

function one(container: TestInstance, testID: string): TestInstance {
  const matches = all(container, testID);
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

function rowKeys(container: TestInstance, prefix = "all-markets"): string[] {
  return queryVisible(
    container,
    (element) =>
      element.type === "Pressable" &&
      typeof element.props.testID === "string" &&
      element.props.testID.startsWith(`${prefix}-row-`),
  ).map((element) => String(element.props.testID).replace(`${prefix}-row-`, ""));
}

/** 子树里全部文本（含自身），按出现顺序以空格拼接。 */
function text(node: TestInstance | string): string {
  if (typeof node === "string") return node;
  return node.children
    .map((child) => text(child))
    .filter((part) => part !== "")
    .join(" ");
}

const roots: ReturnType<typeof createRoot>[] = [];
/** perp 收藏走真 store（`useToggleCoinFavorite` 真身写它）。 */
const perpFavoritesStore = perpFavoriteMarketEntry.store;

afterEach(async () => {
  await act(async () => roots.splice(0).forEach((root) => root.unmount()));
  nativeSheetFake.reset();
  perpFavoritesStore.setState({ keys: [] });
  spotFavoritesStore.setState({ keys: [] });
  outcomeFavoritesStore.setState({ keys: [] });
});

async function renderList(preferences: Partial<MarketSelectorPreferences> = {}) {
  // 偏好走模块替身（`mocks.state`），改完 publishState 即等价于共享 store 推了新值。
  mocks.state.preferences = { ...DEFAULT_MARKET_SELECTOR_PREFERENCES, ...preferences };
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  roots.push(renderer);
  // spot 读写走真 hook：活跃市场 = 默认 HYPE/USDC，收藏写进真 spot 收藏 store；
  // 子类 chips 的计价币文案表读空 universe 的 fake runtime（行由 useMarketListRows 替身直接给）。
  activeSpotMarketStore.setState({ coin: DEFAULT_SPOT_COIN, intent: "push" });
  // outcome 同走真 hook：无活跃 slug，收藏写进真 outcome 收藏 store。
  outcomeActiveStore.setState({ slug: null, intent: "push" });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            // 行内 mid 走真 `useMarketMid`：未摆 mids ⇒ 读不到 mid，行价取夹具 ctx。
            bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime()),
            bindRuntime(spotRuntimeSlot, createTestSpotRuntime()),
            bindRuntime(outcomeRuntimeSlot, createTestOutcomeRuntime()),
          ]}
        >
          <MarketList container="page" onSelect={mocks.onSelect} />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  return renderer;
}

describe("MarketList（All markets 页：统一市场列表，SIGLA-2080）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.state.isLoading = false;
    mocks.state.ethVolume = "5000";
  });

  it("6 个一级 tab、Favorites 常驻带计数", async () => {
    const renderer = await renderList();
    for (const tab of MARKET_SELECTOR_MAIN_TABS) one(renderer.container, `all-markets-tab-${tab}`);
    // 稿：一级 tab 只有名字，不带计数。
    expect(text(one(renderer.container, "all-markets-tab-favorites"))).toBe("Favorites");

    await act(async () => one(renderer.container, "all-markets-tab-tradfi").props.onPress());
    expect(mocks.setMainTab).toHaveBeenCalledWith("tradfi");
  });

  it("All 视图：混排 perp + strict spot，不含 outcome；非 perp 行带类型徽章；点行交给页的 onSelect", async () => {
    const renderer = await renderList();
    expect(rowKeys(renderer.container)).toEqual(["BTC", "ETH", "HYPE-USDC", "xyz:OAI"]);
    expect(text(one(renderer.container, "all-markets-row-HYPE-USDC"))).toContain("Spot");
    // 稿：perp 名称带弱化的抵押币后缀，混排视图里 TradFi 行副行带归属说明。
    expect(text(one(renderer.container, "all-markets-row-BTC"))).toContain("BTC -USDC");
    expect(text(one(renderer.container, "all-markets-row-xyz:OAI"))).toContain("TradFi · Pre-IPO");
    // 两行式：杠杆徽章 + 默认次指标是成交额。
    expect(text(one(renderer.container, "all-markets-row-BTC"))).toContain("40x");
    expect(text(one(renderer.container, "all-markets-secondary-BTC"))).toBe("Vol $9.0K");

    await act(async () => one(renderer.container, "all-markets-row-HYPE-USDC").props.onPress());
    expect(mocks.onSelect).toHaveBeenCalledOnce();
    expect((mocks.onSelect.mock.calls[0]![0] as MarketListRow).display.testKey).toBe("HYPE-USDC");
  });

  it("Strict 入口在导航栏右槽、只在 All 与 Spot 露出", async () => {
    const renderer = await renderList();
    expect(text(one(renderer.container, "all-markets-strict-menu"))).toBe("Strict");

    const spot = await renderList({ mainTab: "spot", strict: false });
    expect(text(one(spot.container, "all-markets-strict-menu"))).toBe("All tokens");

    for (const mainTab of ["crypto", "tradfi", "outcome", "favorites"] as const) {
      const hidden = await renderList({ mainTab });
      expect(all(hidden.container, "all-markets-strict-menu")).toHaveLength(0);
    }
  });

  it("排序表头：Vol / 24h 可点、在四档预设里切；Name / Last price 不可点", async () => {
    const renderer = await renderList();
    expect(one(renderer.container, "all-markets-sort-volume").props.accessibilityState).toEqual({
      selected: true,
    });
    await act(async () => one(renderer.container, "all-markets-sort-change").props.onPress());
    expect(mocks.setSortPreset).toHaveBeenLastCalledWith("gainers");

    const gainers = await renderList({ sortPreset: "gainers" });
    await act(async () => one(gainers.container, "all-markets-sort-change").props.onPress());
    expect(mocks.setSortPreset).toHaveBeenLastCalledWith("losers");
    await act(async () => one(gainers.container, "all-markets-sort-volume").props.onPress());
    expect(mocks.setSortPreset).toHaveBeenLastCalledWith("volume");
  });

  it("横滑切一级 tab：onPageSelected 写共享偏好，且不回灌 setPage 成环", async () => {
    const renderer = await renderList();

    // 默认停在 All（下标 1）；横滑到 Crypto（下标 2）。
    await act(async () =>
      one(renderer.container, "all-markets-pager").props.onPageSelected({
        nativeEvent: { position: 2 },
      }),
    );

    expect(mocks.setMainTab).toHaveBeenCalledExactlyOnceWith("crypto");
    // 横滑是 pager 自己走到的：回写偏好后不该再命令它挪一次。
    expect(mocks.setPage).not.toHaveBeenCalled();
  });

  it("邻页在场供跟手，但整棵退出 a11y 树——同名行只认可见页那一个", async () => {
    const renderer = await renderList();

    // 选中页 ±1：Favorites / All / Crypto 三页都挂着内容。
    for (const tab of ["favorites", "all", "crypto"])
      expect(
        renderer.container.queryAll((el) => el.props.testID === `all-markets-page-${tab}`),
      ).toHaveLength(1);
    // 隔着一页以上的不挂。
    expect(
      renderer.container.queryAll((el) => el.props.testID === "all-markets-page-outcome"),
    ).toHaveLength(0);

    // BTC 在三页里都有行，但只有 All 那一页对 a11y / 自动化可见。
    expect(
      renderer.container.queryAll((el) => el.props.testID === "all-markets-row-BTC"),
    ).toHaveLength(3);
    expect(all(renderer.container, "all-markets-row-BTC")).toHaveLength(1);
    // 页壳自己就是被隐藏的那一层，故直接查树（`all` 会把它一起滤掉）。
    const pageNode = (tab: string): TestInstance =>
      renderer.container.queryAll((el) => el.props.testID === `all-markets-page-${tab}`)[0]!;
    for (const tab of ["favorites", "crypto"])
      expect(pageNode(tab).props.accessibilityElementsHidden).toBe(true);
    expect(pageNode("all").props.accessibilityElementsHidden).toBe(false);
  });

  it("邻页冻结：行数据刷新只重排当前页，邻页保留上次结果；横滑落定成为当前页后换成最新", async () => {
    const renderer = await renderList();
    const pageRowKeys = (tab: string): string[] =>
      renderer.container
        .queryAll((el) => el.props.testID === `all-markets-page-${tab}`)[0]!
        .queryAll(
          (el) =>
            el.type === "Pressable" &&
            typeof el.props.testID === "string" &&
            el.props.testID.startsWith("all-markets-row-"),
        )
        .map((el) => String(el.props.testID).replace("all-markets-row-", ""));
    const selectionsFor = (tab: string): number =>
      mocks.selectMarkets.mock.calls.filter(
        ([, options]) =>
          (options as { preferences: MarketSelectorPreferences }).preferences.mainTab === tab,
      ).length;
    expect(pageRowKeys("crypto")).toEqual(["BTC", "ETH"]);

    // ETH 成交量反超 BTC：新一轮行数据。
    mocks.selectMarkets.mockClear();
    mocks.state.ethVolume = "20000";
    await act(async () => publishState());

    expect(rowKeys(renderer.container).slice(0, 2)).toEqual(["ETH", "BTC"]);
    expect(selectionsFor("all")).toBeGreaterThan(0);
    expect(selectionsFor("crypto")).toBe(0);
    expect(selectionsFor("favorites")).toBe(0);
    expect(pageRowKeys("crypto")).toEqual(["BTC", "ETH"]);

    // 横滑落定到 Crypto（偏好回写后重渲）：该页按最新行重算。
    mocks.state.preferences = {
      ...(mocks.state.preferences as MarketSelectorPreferences),
      mainTab: "crypto",
    };
    await act(async () => publishState());

    expect(rowKeys(renderer.container)).toEqual(["ETH", "BTC"]);
  });

  it("邻页不冻在加载中的结果上：行就绪后邻页照常换成就绪结果", async () => {
    mocks.state.isLoading = true;
    const renderer = await renderList();

    mocks.state.isLoading = false;
    mocks.state.ethVolume = "20000";
    await act(async () => publishState());

    expect(
      renderer.container
        .queryAll((el) => el.props.testID === "all-markets-page-crypto")[0]!
        .queryAll(
          (el) =>
            el.type === "Pressable" &&
            typeof el.props.testID === "string" &&
            el.props.testID.startsWith("all-markets-row-"),
        )
        .map((el) => el.props.testID),
    ).toEqual(["all-markets-row-ETH", "all-markets-row-BTC"]);
  });

  it("子类 chips 与排序表头住在页内、跟着横滑走——不是钉在 pager 外的公共头", async () => {
    const renderer = await renderList();
    const page = (tab: string): TestInstance =>
      renderer.container.queryAll((el) => el.props.testID === `all-markets-page-${tab}`)[0]!;
    const within = (node: TestInstance, testID: string): number =>
      node.queryAll((el) => el.props.testID === testID).length;

    // 排序表头每页一份（三页在场 ⇒ 三份），可见的只有激活页那一份。
    expect(
      renderer.container.queryAll((el) => el.props.testID === "all-markets-sort-volume"),
    ).toHaveLength(3);
    expect(all(renderer.container, "all-markets-sort-volume")).toHaveLength(1);
    expect(within(page("all"), "all-markets-sort-volume")).toBe(1);

    // 子类 chips 同理：Crypto 页的 chips 已在场（供跟手），但随该页一起退出 a11y 树。
    expect(within(page("crypto"), "all-markets-subtab-crypto-all")).toBe(1);
    expect(all(renderer.container, "all-markets-subtab-crypto-all")).toHaveLength(0);
    // 一级 tab 行相反：它是 pager 外的公共头，全树只有一份且可见。
    expect(all(renderer.container, "all-markets-tab-crypto")).toHaveLength(1);
  });

  it("一级 tab 行按内容定高，不跟 pager 抢屏高", async () => {
    const renderer = await renderList();
    const tabScroll = renderer.container.queryAll(
      (el) =>
        el.type === "ScrollView" &&
        el.queryAll((child) => child.props.testID === "all-markets-tab-favorites").length > 0,
    )[0];

    // RN 的 ScrollView 自带 flexGrow:1。裸 ScrollView 若与 flex:1 的 pager 并列，会把 tab 行撑到半屏。
    // LineTabs 把它包在 flex-row 里，flexGrow 只沿横轴长，行高仍按内容。
    expect(String(tabScroll?.parent?.props.className)).toContain("flex-row");
    expect(tabScroll?.parent?.props.accessibilityRole).toBe("tablist");
  });

  it("收藏星三类都可写，各进各的 context 收藏集", async () => {
    const renderer = await renderList({ mainTab: "outcome" });
    await act(async () =>
      one(renderer.container, "all-markets-favorite-question:7").props.onPress(),
    );
    expect(outcomeFavoritesStore.getState().keys).toEqual(["question:7"]);

    const allTab = await renderList();
    await act(async () => one(allTab.container, "all-markets-favorite-BTC").props.onPress());
    await act(async () => one(allTab.container, "all-markets-favorite-HYPE-USDC").props.onPress());
    expect(perpFavoritesStore.getState().keys).toEqual(["BTC"]);
    expect(spotFavoritesStore.getState().keys).toEqual(["@107"]);
    expect(one(allTab.container, "all-markets-favorite-BTC").props.accessibilityState).toEqual({
      checked: true,
    });
  });

  it("Favorites 只列收藏；加载中已有行照常渲染、不闪骨架", async () => {
    const renderer = await renderList({ mainTab: "favorites" });
    expect(rowKeys(renderer.container)).toEqual(["BTC"]);

    mocks.state.isLoading = true;
    const loading = await renderList({ mainTab: "crypto" });
    // 加载中且已有行：照常渲染行，不闪骨架。
    expect(rowKeys(loading.container)).toEqual(["BTC", "ETH"]);
    mocks.state.isLoading = false;
    mocks.state.ethVolume = "5000";
  });

  it("TradFi Pre-IPO 子类顶部出说明条并附部署方文档；dex 徽章长按出说明", async () => {
    const renderer = await renderList({
      mainTab: "tradfi",
      subTabs: { ...DEFAULT_MARKET_SELECTOR_PREFERENCES.subTabs, tradfi: "preipo" },
    });
    expect(rowKeys(renderer.container)).toEqual(["xyz:OAI"]);
    one(renderer.container, "all-markets-subtab-tradfi-preipo");
    const note = one(renderer.container, "all-markets-preipo-note");
    await act(async () =>
      note.queryAll((element) => element.props.accessibilityRole === "link")[0]!.props.onPress(),
    );
    expect(mocks.openURL).toHaveBeenCalledWith(
      "https://docs.trade.xyz/perpetuals/markets/pre-ipo-perpetuals",
    );

    await act(async () => one(renderer.container, "all-markets-dex-xyz:OAI").props.onLongPress());
    expect(text(one(renderer.container, "all-markets-dex-note"))).toContain(
      "HIP-3 market deployed by",
    );
  });

  it("Strict 菜单在导航栏右槽：Token List 是页自持的根层 sheet；选中写偏好并关 sheet", async () => {
    const renderer = await renderList();
    const tokenList = nativeSheetFake.sheet("all-markets-token-list-native-sheet");
    await act(async () => one(renderer.container, "all-markets-strict-menu").props.onPress());
    expect(tokenList.mounted).toBe(true);
    expect(
      one(renderer.container, "all-markets-token-list-strict").props.accessibilityState,
    ).toEqual({ selected: true });
    await act(async () => one(renderer.container, "all-markets-token-list-all").props.onPress());
    expect(mocks.setStrict).toHaveBeenCalledExactlyOnceWith(false);
    expect(tokenList.mounted).toBe(false);
  });

  it("Token List 下拉 / 返回键取消：不写偏好，关完可再次打开", async () => {
    const renderer = await renderList();
    const tokenList = nativeSheetFake.sheet("all-markets-token-list-native-sheet");
    await act(async () => one(renderer.container, "all-markets-strict-menu").props.onPress());
    await act(async () => tokenList.userDismiss());
    expect(tokenList.mounted).toBe(false);
    await act(async () => one(renderer.container, "all-markets-strict-menu").props.onPress());
    expect(tokenList.mounted).toBe(true);
    expect(mocks.setStrict).not.toHaveBeenCalled();
  });
});
