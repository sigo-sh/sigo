// SIGLA-863：下架永续市场在交易屏显示下架提示条、盘口 + 下单卡整块不渲染（HL 下架后不再接受任何新订单）。
// SIGLA-2055：该币有实盘策略部署在跑时，行情头下提示手动交易会干扰策略（不拦截下单）。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import { perpsRuntimeSlot } from "@sigla/perps";
import { selectPerpMarket } from "@sigla/perps/shell";
import { createTestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { strategyRuntimeSlot } from "@sigla/strategy";
import { createTestStrategyRuntime } from "@sigla/strategy/testing";

import { PerpsTradeSurface } from "./PerpsTradeSurface";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  /** 活跃 perp 市场：真 `useActiveMarket` 读活跃市场 store + fake runtime 的 universe。 */
  market: undefined as undefined | { coin: string; isDelisted: boolean },
  orderForm: vi.fn(),
  orderBook: vi.fn(),
  delistedBanner: vi.fn(),
  /** 名下活跃的实盘部署：真 `useActiveLiveDeployments` 经 fake runtime 的部署列表端点读到（只摆币）。 */
  liveCoins: [] as string[],
}));

vi.mock("react-native", () => ({ ActivityIndicator: "ActivityIndicator", View: "View" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ navigate: vi.fn() }) }));
vi.mock("../../platform/auth/AuthGate", () => ({ useAuthedAddress: () => undefined }));
vi.mock("../../platform/market-picker/MarketPickerSheet", () => ({
  MarketPickerSheet: () => null,
}));
vi.mock("../../platform/market-picker/useMarketPicker", () => ({
  useMarketPicker: () => ({ controller: {}, open: async () => undefined }),
}));
vi.mock("../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("../../platform/navigation/TabBarSpacer", () => ({ TabBarSpacer: () => null }));
vi.mock("../../platform/navigation/tabScrollToTop", () => ({
  useTabScrollToTopScrollView: () => ({ current: null }),
}));
vi.mock("../../platform/navigation/tradePositionsScrollIntent", () => ({
  useRegisterTradePositionsScrollTarget: () => undefined,
}));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#fff" }),
}));
vi.mock("@lingui/react", () => ({
  Trans: ({ message, values }: { message: string; values?: Record<string, string> }) =>
    message.replace(/\{(\w+)\}/g, (_, key: string) => values?.[key] ?? ""),
}));
vi.mock("../bot/useBotOwnerSession", async () => {
  const { createTestStrategyOwnerSession: session } = await import("@sigla/strategy/testing");
  const owner = session();
  return { useBotOwnerSession: () => owner };
});
vi.mock("../../ui", () => ({
  Callout: ({ children, testID }: { children: ReactNode; testID: string }) =>
    createElement("Callout", { testID }, children),
  Sheet: () => null,
  useSheet: () => ({ present: vi.fn(), confirm: vi.fn(), cancel: vi.fn() }),
  FormScrollView: ({ children }: { children: ReactNode }) => children,
  // 真 `useActiveMarket` 在 universe 到达前回 undefined：首帧走加载占位。
  LoadingPanel: () => null,
}));
vi.mock("./market-data/MarketHeader", () => ({ MarketHeader: () => null }));
vi.mock("./market-data/DelistedMarketBanner", () => ({
  DelistedMarketBanner: () => {
    mocks.delistedBanner();
    return null;
  },
}));
vi.mock("./market-data/order-book/PerpsOrderBookPanel", () => ({
  PerpsOrderBookPanel: () => {
    mocks.orderBook();
    return null;
  },
}));
vi.mock("./order-form/OrderForm", () => ({
  OrderForm: () => {
    mocks.orderForm();
    return null;
  },
}));
vi.mock("./PerpsOrderTicketContext", () => ({
  PerpsOrderTicketProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("./positions/PositionsOrdersPanel", () => ({ PositionsOrdersPanel: () => null }));
vi.mock("../messages/group/MarketGroupCard", () => ({ MarketGroupCard: () => null }));
vi.mock("./TradeSettingsSheet", () => ({ TradeSettingsSheet: () => null }));

function perpMarket(isDelisted: boolean): { coin: string; isDelisted: boolean } {
  return { coin: isDelisted ? "MATIC" : "ETH", isDelisted };
}

/** 经真写口把活跃市场切到 `coin`（活跃市场 store 是模块级单例）。 */
function selectActivePerp(coin: string): void {
  act(() => selectPerpMarket(coin));
}

const budget = {
  columnBudget: undefined,
  onViewportLayout: vi.fn(),
  onOrderFormLayout: vi.fn(),
};

/** 部署列表里的一条活跃实盘部署（只有交易页要的字段）。 */
const liveItem = (coin: string) => ({
  deployment: {
    id: `d-${coin}`,
    mode: "live",
    status: "running",
    scriptId: "s-1",
    config: { coin },
  },
  account: { position: { direction: "long" } },
  scriptName: "RSI Dip Buyer",
  versionNumber: 3,
});

async function paint() {
  const runtime = createTestStrategyRuntime({
    api: {
      listDeployments: () =>
        Promise.resolve({ items: mocks.liveCoins.map(liveItem), nextBefore: null } as never),
    },
  });
  const market = mocks.market;
  if (market !== undefined) selectActivePerp(market.coin);
  const perps = createTestPerpsRuntime({
    markets:
      market === undefined
        ? []
        : [{ coin: market.coin, szDecimals: 1, isDelisted: market.isDelisted }],
  });
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={new QueryClient()}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(strategyRuntimeSlot, runtime),
            bindRuntime(perpsRuntimeSlot, perps),
          ]}
        >
          <PerpsTradeSurface budget={budget} />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  for (let tick = 0; tick < 3; tick += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
  return renderer;
}

afterEach(() => {
  mocks.market = undefined;
  mocks.liveCoins = [];
  mocks.orderForm.mockClear();
  mocks.orderBook.mockClear();
  mocks.delistedBanner.mockClear();
});

describe("PerpsTradeSurface", () => {
  it("正常市场渲染下单卡、无下架提示", async () => {
    mocks.market = perpMarket(false);
    const renderer = await paint();

    expect(mocks.orderForm).toHaveBeenCalled();
    expect(mocks.orderBook).toHaveBeenCalled();
    expect(mocks.delistedBanner).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("下架市场显示下架提示条、盘口 + 下单卡整块不渲染", async () => {
    mocks.market = perpMarket(true);
    const renderer = await paint();

    expect(mocks.delistedBanner).toHaveBeenCalled();
    expect(mocks.orderForm).not.toHaveBeenCalled();
    expect(mocks.orderBook).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("当前币有实盘策略部署在跑：行情头下提示手动交易会干扰策略；别的币上的不算", async () => {
    mocks.market = perpMarket(false);
    mocks.liveCoins = ["BTC"];
    const elsewhere = await paint();
    expect(
      elsewhere.container.queryAll((e) => e.props.testID === "trade-live-strategy-callout"),
    ).toHaveLength(0);
    await act(async () => elsewhere.unmount());

    mocks.liveCoins = ["BTC", "ETH"];
    const renderer = await paint();
    const [callout] = renderer.container.queryAll(
      (e) => e.props.testID === "trade-live-strategy-callout",
    );
    expect(callout?.children).toEqual([
      "A live strategy is running on ETH. Manual trades can interfere with it.",
    ]);
    await act(async () => renderer.unmount());
  });
});
