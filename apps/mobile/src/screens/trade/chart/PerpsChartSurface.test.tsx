// SIGLA-863：下架永续市场的行情详情屏不给跳去下单的 Buy / Sell CTA（HL 下架后不再接受任何新订单）。
import { act, useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import { perpsRuntimeSlot } from "@sigla/perps";
import { selectPerpMarket } from "@sigla/perps/shell";
import {
  createTestPerpsRuntime,
  orderDraftTestDriver,
  seedOrderDraft,
  type TestPerpMarketSeed,
} from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import type { ChartPresentation } from "./ChartPresentation";
import { PerpsChartSurface } from "./PerpsChartSurface";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, __DEV__: false });

const PUSH: { readonly kind: "push" } = { kind: "push" };

const mocks = vi.hoisted(() => ({
  /** 活跃市场摆设：null = universe 里没有它（市场未解析）。 */
  market: null as TestPerpMarketSeed | null,
  actionBar: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock("../../../ui", async () => ({
  Screen: "Screen",
  Header: "Header",
  SheetHeader: "SheetHeader",
  ...(await vi.importActual("../../../ui/primitives/field-error/FieldError")),
  LoadingPanel: "LoadingPanel",
}));
vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  ScrollView: "ScrollView",
  View: "View",
}));
// 宏编译成 @lingui/react 的 useLingui()._(descriptor)
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (descriptor: { message?: string; id: string }) => descriptor.message ?? descriptor.id,
  }),
}));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: "SafeAreaView" }));
vi.mock("expo-router", () => ({
  useRouter: () => ({ navigate: mocks.navigate, back: vi.fn() }),
  useLocalSearchParams: () => ({}),
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#fff" }),
}));
vi.mock("../../../platform/market-picker/MarketPickerSheet", () => ({
  MarketPickerSheet: () => null,
}));
vi.mock("../../../platform/market-picker/useMarketPicker", () => ({
  useMarketPicker: () => ({ controller: {}, open: async () => undefined }),
}));
vi.mock("./ChartHeader", () => ({ ChartHeader: "ChartHeader" }));
vi.mock("./kline/KlineChart", () => ({ KlineChart: "KlineChart" }));
vi.mock("./ChartBottomTabs", () => ({ ChartBottomTabs: "ChartBottomTabs" }));
vi.mock("./ChartActionBar", () => ({
  ChartActionBar: (props: { onBuy: () => void; onSell: () => void }) => {
    mocks.actionBar(props);
    return null;
  },
}));

function perpMarket(isDelisted: boolean): TestPerpMarketSeed {
  return { coin: isDelisted ? "MATIC" : "ETH", szDecimals: 1, maxLeverage: 20, isDelisted };
}

/** 活跃市场走真 active-market 写口（全局单例 store）：切到摆设市场的 coin（无摆设 = 一个不在 universe 里的币）。 */
function SelectActive({ coin }: { readonly coin: string }): null {
  useEffect(() => selectPerpMarket(coin), [coin]);
  return null;
}

/** 真 `useActiveMarket` / `usePerpsCandleFeed` / `presetOrderSide` 跑在 fake perps runtime 上。 */
async function paint(presentation: ChartPresentation = PUSH) {
  const renderer = createRoot();
  const runtime = createTestPerpsRuntime({ markets: mocks.market === null ? [] : [mocks.market] });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(perpsRuntimeSlot, runtime),
          ]}
        >
          <SelectActive coin={mocks.market?.coin ?? "NOPE"} />
          <PerpsChartSurface presentation={presentation} />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  // 市场元数据查询异步落定。
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  return renderer;
}

function lastActionBar(): { onBuy: () => void; onSell: () => void } {
  return mocks.actionBar.mock.calls.at(-1)?.[0] as { onBuy: () => void; onSell: () => void };
}

afterEach(() => {
  mocks.market = null;
  mocks.actionBar.mockClear();
  mocks.navigate.mockClear();
});

describe("PerpsChartSurface", () => {
  it("正常市场渲染 Buy / Sell CTA", async () => {
    mocks.market = perpMarket(false);
    const renderer = await paint();

    expect(mocks.actionBar).toHaveBeenCalled();
    expect(renderer.container.queryAll((element) => element.type === "KlineChart")).toHaveLength(1);
    await act(async () => renderer.unmount());
  });

  it("下架市场不渲染 Buy / Sell CTA", async () => {
    mocks.market = perpMarket(true);
    const renderer = await paint();

    expect(mocks.actionBar).not.toHaveBeenCalled();
    expect(renderer.container.queryAll((element) => element.type === "KlineChart")).toHaveLength(0);
    expect(renderer.container.queryAll((element) => element.type === "ChartHeader")).toHaveLength(
      1,
    );
    expect(
      renderer.container.queryAll((element) => element.type === "ChartBottomTabs"),
    ).toHaveLength(1);
    await act(async () => renderer.unmount());
  });

  // 下架市场没有吸底栏：push 屏垫底安全区；sheet 内原生（insetAdjustment automatic）已让，不再垫第二份。
  it("下架市场的底安全区垫片只在 push 呈现出现", async () => {
    mocks.market = perpMarket(true);
    const isSpacer = (element: { type: unknown }) => element.type === "SafeAreaView";

    const pushed = await paint();
    expect(pushed.container.queryAll(isSpacer)).toHaveLength(1);
    await act(async () => pushed.unmount());

    const sheet = await paint({ kind: "sheet", onClose: vi.fn(), onTrade: vi.fn() });
    expect(sheet.container.queryAll(isSpacer)).toHaveLength(0);
    await act(async () => sheet.unmount());
  });

  it("市场未解析时保留加载态，不挂 K 线或 CTA", async () => {
    const renderer = await paint();

    expect(renderer.container.queryAll((element) => element.type === "LoadingPanel")).toHaveLength(
      1,
    );
    expect(renderer.container.queryAll((element) => element.type === "KlineChart")).toHaveLength(0);
    expect(mocks.actionBar).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("push 呈现：Buy 预设方向后直接切 Trade tab", async () => {
    mocks.market = perpMarket(false);
    seedOrderDraft({ side: "sell" });
    const renderer = await paint();

    act(() => lastActionBar().onBuy());
    expect(orderDraftTestDriver.read().side).toBe("buy");
    expect(mocks.navigate).toHaveBeenCalledWith("/(tabs)/trade");
    await act(async () => renderer.unmount());
  });

  // SIGLA-2082：sheet 呈现的落 Trade 归持有者（整栈收起），surface 只预设方向、不自己导航。
  it("sheet 呈现：Sell 预设方向后交给持有者收起，不自己导航；外壳不出原生导航栏", async () => {
    mocks.market = perpMarket(false);
    const onTrade = vi.fn();
    seedOrderDraft({ side: "buy" });
    const renderer = await paint({ kind: "sheet", onClose: vi.fn(), onTrade });

    act(() => lastActionBar().onSell());
    expect(orderDraftTestDriver.read().side).toBe("sell");
    expect(onTrade).toHaveBeenCalledOnce();
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(renderer.container.queryAll((element) => element.type === "Screen")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("sheet 呈现的加载态给 ✕ 而不是原生导航栏", async () => {
    const renderer = await paint({ kind: "sheet", onClose: vi.fn(), onTrade: vi.fn() });

    expect(renderer.container.queryAll((element) => element.type === "SheetHeader")).toHaveLength(
      1,
    );
    expect(renderer.container.queryAll((element) => element.type === "Header")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });
});
