// SIGLA-597：现货 chart 屏的能力面——K 线吃 spot candle feed + spot coin 语法与精度，
// 底部只剩盘口 / 成交（Funding **缺席**，ADR-0117），CTA 按现货措辞印 Buy / Sell。
import { act } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot } from "@sigla/spot";
import {
  activeSpotMarketStore,
  createTestSpotRuntime,
  DEFAULT_SPOT_COIN,
  SpotMarket,
} from "@sigla/spot/testing";

import { SpotChartSurface } from "./SpotChartSurface";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const PUSH: { readonly kind: "push" } = { kind: "push" };

const market = new SpotMarket({
  name: "HYPE",
  tokenIdx: 150,
  assetIndex: 107,
  wsCoin: "@107",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
  isCanonical: false,
  isStrict: true,
});
const mocks = vi.hoisted(() => ({ kline: vi.fn(), navigate: vi.fn() }));

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
// 指示条与 pager 高度走 reanimated；这里不断言几何，只要它渲染得出来 ⇒ 默认档即可。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
vi.mock("react-native-pager-view", () => ({ default: "PagerView" }));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: "SafeAreaView",
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ navigate: mocks.navigate, back: vi.fn() }) }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#fff" }),
}));
vi.mock("../../../platform/market-picker/MarketPickerSheet", () => ({
  MarketPickerSheet: () => null,
}));
vi.mock("../../../platform/market-picker/useMarketPicker", () => ({
  useMarketPicker: () => ({ controller: {}, open: async () => undefined }),
}));
vi.mock("../../../ui", async () => {
  const { SwipeTabs } = await vi.importActual<typeof import("../../../ui")>(
    "../../../ui/patterns/swipe-tabs/SwipeTabs",
  );
  return {
    Screen: "Screen",
    ...(await vi.importActual("../../../ui/patterns/bottom-action-bar/BottomActionBar")),
    SwipeTabs,
    Button: "Button",
    // 元数据异步到达前先过一帧 ChartLoading（真 `useActiveSpotMarket` 的过渡态）。
    Header: "Header",
    LoadingPanel: "LoadingPanel",
  };
});
vi.mock("./spot/SpotChartHeader", () => ({ SpotChartHeader: () => null }));
vi.mock("./kline/KlineChart", () => ({
  KlineChart: (props: unknown) => {
    mocks.kline(props);
    return null;
  },
}));
vi.mock("./spot/SpotChartOrderBookTab", () => ({
  SpotChartOrderBookTab: () => null,
  SpotChartOrderBookGroupingTrigger: () => null,
}));
vi.mock("./spot/SpotChartRecentTradesTab", () => ({ SpotChartRecentTradesTab: () => null }));

const i18n = setupI18n({ locale: "en", messages: { en: {} } });

function queryAllByTestId(container: TestInstance, testID: string): TestInstance[] {
  return container.queryAll((element) => element.props.testID === testID);
}

async function paint() {
  const renderer = createRoot({ textComponentTypes: ["Text", "Button"] });
  // 活跃 spot 市场走真 store + fake runtime：默认定位串 HYPE/USDC 解析到上面的 HYPE 市场。
  activeSpotMarketStore.setState({ coin: DEFAULT_SPOT_COIN, intent: "push" });
  const spot = createTestSpotRuntime({ markets: [market] });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(spotRuntimeSlot, spot),
          ]}
        >
          <I18nProvider i18n={i18n}>
            <SpotChartSurface presentation={PUSH} />
          </I18nProvider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  // spot 元数据异步到达，市场解析出来后才离开 ChartLoading。
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  return { renderer, candleFeed: spot.candles };
}

describe("SpotChartSurface", () => {
  it("K 线吃 spot candle feed，coin 用 wsCoin、市场类型标 spot", async () => {
    const { renderer, candleFeed } = await paint();

    const props = mocks.kline.mock.calls.at(-1)?.[0] as
      | { candleFeed: unknown; market: { kind: string; hlCoin: string; szDecimals: number } }
      | undefined;
    expect(props?.candleFeed).toBe(candleFeed);
    expect(props?.market.kind).toBe("spot");
    // HL spot 的 candle / WS coin 语法是 `@{index}`，不是 pair 显示名。
    expect(props?.market.hlCoin).toBe("@107");
    expect(props?.market.szDecimals).toBe(2);

    await act(async () => renderer.unmount());
  });

  it("底部只有盘口 / 成交两档，Funding tab 缺席", async () => {
    const { renderer } = await paint();

    expect(queryAllByTestId(renderer.container, "chart-tab-book")).toHaveLength(1);
    expect(queryAllByTestId(renderer.container, "chart-tab-trades")).toHaveLength(1);
    expect(queryAllByTestId(renderer.container, "chart-tab-funding")).toHaveLength(0);

    await act(async () => renderer.unmount());
  });
});
