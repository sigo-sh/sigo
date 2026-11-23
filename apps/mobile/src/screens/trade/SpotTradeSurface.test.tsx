import { act, createElement, type ReactElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime, selectSpotMarket, SpotMarket } from "@sigla/spot/testing";
import { strategyRuntimeSlot } from "@sigla/strategy";
import { createTestStrategyRuntime } from "@sigla/strategy/testing";

import { SpotTradeSurface } from "./SpotTradeSurface";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const market = new SpotMarket({
  name: "HYPE",
  tokenIdx: 150,
  assetIndex: 1035,
  wsCoin: "@1035",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
  isCanonical: false,
  isStrict: true,
});

const mocks = vi.hoisted(() => ({ navigate: vi.fn(), header: vi.fn() }));

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: "SafeAreaView",
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("../../platform/auth/readIdentityContext", () => ({
  useReadIdentity: () => ({ address: undefined }),
}));
vi.mock("../../platform/market-picker/MarketPickerSheet", () => ({
  MarketPickerSheet: () => null,
}));
vi.mock("../../platform/market-picker/useMarketPicker", () => ({
  useMarketPicker: () => ({ controller: {}, open: async () => undefined }),
}));
vi.mock("../../ui", async () => ({
  ...(await vi.importActual("../../ui/primitives/field-error/FieldError")),
  LoadingPanel: "LoadingPanel",
  Sheet: () => null,
  useSheet: () => ({ present: vi.fn(), confirm: vi.fn(), cancel: vi.fn() }),
  Button: "Button",
  FormScrollView: "ScrollView",
  KEYBOARD_BOTTOM_OFFSET: 16,
}));
vi.mock("./TradeSettingsSheet", () => ({ TradeSettingsSheet: () => null }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ navigate: mocks.navigate }) }));
vi.mock("../messages/group/MarketGroupCard", () => ({ MarketGroupCard: () => null }));
vi.mock("./market-data/SpotMarketHeader", () => ({
  SpotMarketHeader: (props: { readonly onChart: () => void }) => {
    mocks.header(props);
    return null;
  },
}));
// 没有所有者会话：真 `useActiveLiveDeployments` 不拉，恒为空
vi.mock("../bot/useBotOwnerSession", () => ({ useBotOwnerSession: () => null }));
vi.mock("./spot/SpotBalancesOrdersPanel", () => ({
  SpotBalancesOrdersPanel: () =>
    createElement("SpotBalancesOrdersPanel", { testID: "visible-spot-account-panel" }),
}));
vi.mock("./market-data/order-book/SpotOrderBookPanel", () => ({
  SpotOrderBookPanel: () =>
    createElement("SpotOrderBookPanel", { testID: "visible-spot-order-book" }),
}));
vi.mock("./spot/SpotOrderForm", () => ({
  SpotOrderForm: () => createElement("SpotOrderForm", { testID: "visible-spot-order-form" }),
}));
vi.mock("./spot/SpotOrderTicketProvider", () => ({
  SpotOrderTicketProvider: ({ children }: { readonly children: ReactNode }) => children,
}));

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

/** 活跃市场与 universe 走真 spot hook：fake runtime 摆一个 HYPE/USDC 市场；实盘部署提示走真 strategy hook（无会话不拉）。 */
function withSpot(element: ReactElement): ReactElement {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(spotRuntimeSlot, createTestSpotRuntime({ markets: [market] })),
          bindRuntime(strategyRuntimeSlot, createTestStrategyRuntime()),
        ]}
      >
        {element}
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

/** 等 spot 元数据（React Query + fake info）落定。 */
async function flushSpotMetadata(): Promise<void> {
  for (let tick = 0; tick < 3; tick += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

beforeEach(() => {
  selectSpotMarket("HYPE/USDC");
});

const budget = {
  columnBudget: 320,
  onViewportLayout: () => undefined,
  onOrderFormLayout: () => undefined,
};

describe("SpotTradeSurface", () => {
  it("主交易区同时展示盘口与下单表单，下方接账户区（余额 / 挂单）", async () => {
    const renderer = createRoot();

    await act(async () => renderer.render(withSpot(<SpotTradeSurface budget={budget} />)));
    await flushSpotMetadata();

    const primary = getByTestId(renderer.container, "spot-trade-primary");
    expect(getByTestId(primary, "visible-spot-order-book")).toBeDefined();
    expect(getByTestId(primary, "visible-spot-order-form")).toBeDefined();
    // 账户区就一块（Recent trades 卡已删除：市场级数据不进账户区，ADR-0117）。
    expect(getByTestId(renderer.container, "visible-spot-account-panel")).toBeDefined();

    await act(async () => renderer.unmount());
  });

  it("现货 header 的 K 线键进 chart 屏（SIGLA-597：现货看图能力已打通）", async () => {
    const renderer = createRoot();

    await act(async () => renderer.render(withSpot(<SpotTradeSurface budget={budget} />)));
    await flushSpotMetadata();

    const props = mocks.header.mock.calls.at(-1)?.[0] as { onChart: () => void } | undefined;
    expect(props?.onChart).toBeTypeOf("function");
    props?.onChart();
    expect(mocks.navigate).toHaveBeenCalledWith("/chart");

    await act(async () => renderer.unmount());
  });

  it("同一 Spot market 的 state-reset 边界不会产生 duplicate key LogBox", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const renderer = createRoot();

    await act(async () => renderer.render(withSpot(<SpotTradeSurface budget={budget} />)));
    await flushSpotMetadata();

    expect(
      consoleError.mock.calls.some((call) =>
        call.some((argument) => String(argument).includes("same key")),
      ),
    ).toBe(false);

    await act(async () => renderer.unmount());
    consoleError.mockRestore();
  });
});
