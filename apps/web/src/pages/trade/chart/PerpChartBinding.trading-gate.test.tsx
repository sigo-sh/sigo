// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider, type TradingSigner } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot, type AssetCtx, type OrderFields } from "@sigla/perps";
import {
  activePerpMarketStore,
  createTestPerpsRuntime,
  Order,
  PerpMarket,
  type TestPerpsRuntime,
} from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@/platform/i18n/renderWithI18n.fixture";

import { useCanShowTradeChart } from "../tradeSurfaceStore";
import { PerpChartBinding } from "./PerpChartBinding";
import { TradeChartHost } from "./TradeChartHost";

const modifyMutate = vi.fn();
// 撤单走真 `useCancelOrderActions`：写出去那一步落在测试 signer 的 SDK `cancel` 上。
const exchangeCancel = vi.fn();
const tradingIntentGuard = vi.fn();
let canAttempt = true;
let tradingSigner: TradingSigner | undefined;
/** 当前账户挂单：真 `useOpenOrders` 经 fake runtime 首读它；图表线替身同读。 */
let openOrders: Order[] = [];
/** 写门拦下的改单回执：由用例在「pending 已提交」后手动放行，回执与 pending 的先后不靠调度器碰运气。 */
let releaseWriteBlocked: (() => void) | undefined;

/** universe：ETH 在前（assetIndex 0），下架的 MATIC 在后。 */
const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 0,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

const delistedMarket = new PerpMarket({
  coin: "MATIC",
  assetIndex: 1,
  szDecimals: 1,
  maxLeverage: 20,
  onlyIsolated: false,
  isDelisted: true,
});

function order(overrides: Partial<OrderFields> = {}): Order {
  return new Order({
    oid: 42,
    coin: "ETH",
    side: "sell",
    limitPrice: "1700",
    size: "0.2",
    originalSize: "0.2",
    timestamp: 1,
    reduceOnly: false,
    orderType: "Limit",
    triggerCondition: "N/A",
    triggerPrice: "0",
    tif: "Gtc",
    isPositionTpsl: false,
    ...overrides,
  });
}

/** Order entity → HL `frontendOpenOrders` wire（fake runtime 经真 mapper 解码回 entity）。 */
function orderWire(item: Order): Record<string, unknown> {
  return {
    oid: item.oid,
    coin: item.coin,
    side: item.side === "buy" ? "B" : "A",
    limitPx: item.limitPrice,
    sz: item.size,
    origSz: item.originalSize,
    timestamp: item.timestamp,
    reduceOnly: item.reduceOnly,
    orderType: item.orderType,
    triggerCondition: item.triggerCondition,
    triggerPx: item.triggerPrice,
    tif: item.tif,
    isPositionTpsl: item.isPositionTpsl,
    isTrigger: item.triggerCondition !== "N/A",
    children: [],
  };
}

function markCtx(px: string): AssetCtx {
  return {
    dayNtlVlm: "0",
    funding: "0",
    openInterest: "0",
    prevDayPx: px,
    markPx: px,
    midPx: px,
    oraclePx: px,
    premium: null,
  };
}

let perps: TestPerpsRuntime;
let queryClient: QueryClient;

vi.mock("@sigla/trade-settings", () => ({
  useQuickOrderPreferences: () => ({ enabled: true, plusEnabled: true }),
  useCandleColors: () => undefined,
}));

vi.mock("@/platform/theme/theme", () => ({
  useThemeStore: (selector: (state: { theme: string }) => unknown) => selector({ theme: "dark" }),
}));
vi.mock("@/platform/i18n/localeStore", () => ({ useLocaleLang: () => "en-US" }));

vi.mock("@sigla/uikit/ui/sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), loading: vi.fn(), dismiss: vi.fn() },
}));

vi.mock("@sigla/widgets/tradingview", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/widgets/tradingview")>()),
  encodeChartTicker: (namespace: string, symbol: string) => `${namespace}:${symbol}`,
  TradingViewLoading: () => null,
  LazyTradingViewKlineWidget: function FakeTradingViewWidget(props: {
    orderLines: ReadonlyArray<{
      price: string;
      qty: string;
      editable: boolean;
      cancellable: boolean;
      status?: string;
    }>;
    onOrderLineMove: (payload: { lineId: string; rawPrice: number }) => boolean;
    onOrderLineCancel: (payload: { lineId: string }) => void;
    onQuickOrderPoint: (point: { rawPrice: number; time: number; anchorY: number }) => void;
    quickOrderPlusEnabled: boolean;
  }) {
    const authoritativePrice = props.orderLines[0]?.price ?? "";
    return (
      <div>
        <span data-testid="line-price">{authoritativePrice}</span>
        <span data-testid="line-qty">{props.orderLines[0]?.qty}</span>
        <span data-testid="line-status">{String(props.orderLines[0]?.status)}</span>
        <span data-testid="line-editable">{String(props.orderLines[0]?.editable)}</span>
        <span data-testid="line-cancellable">{String(props.orderLines[0]?.cancellable)}</span>
        <span data-testid="plus-enabled">{String(props.quickOrderPlusEnabled)}</span>
        <button
          type="button"
          data-testid="drag-line"
          onClick={(event) => {
            const price = event.currentTarget.parentElement?.querySelector(
              '[data-testid="line-price"]',
            );
            if (price) price.textContent = "1800";
            if (!props.onOrderLineMove({ lineId: "42", rawPrice: 1800 })) {
              if (price) price.textContent = authoritativePrice;
            }
          }}
        />
        <button
          type="button"
          data-testid="cancel-line"
          onClick={() => props.onOrderLineCancel({ lineId: "42" })}
        />
        <button
          type="button"
          data-testid="quick-order-point"
          onClick={() =>
            props.onQuickOrderPoint({ rawPrice: 1800, time: 1_700_000_000, anchorY: 160 })
          }
        />
      </div>
    );
  },
}));

// 导航记忆读路由参数，本测试不挂 router。
vi.mock("../useRememberTradeMarket", () => ({ useRememberTradeMarket: () => undefined }));
vi.mock("./quick-order/QuickOrderController", () => ({
  QuickOrderController: (props: { point: unknown }) =>
    props.point ? <span data-testid="quick-order-menu" /> : null,
}));
vi.mock("./useModifyOrderLine", () => ({
  useModifyOrderLine: () => ({
    isPending: false,
    variables: undefined,
    mutate: (vars: unknown, options: { onSuccess?: (result: { status: string }) => void }) => {
      if (tradingIntentGuard()) {
        modifyMutate(vars, options);
        return;
      }
      // 回执交给用例放行：入口动作现为真 async run()，pending 落在调度器排的一帧里，
      // 回执须在该帧提交之后再回来，否则两次 setState 合批、乐观位置无从撤回。
      releaseWriteBlocked = () => options.onSuccess?.({ status: "writeBlocked" });
    },
  }),
}));
vi.mock("./useOrderLines", () => ({
  useOrderLines: (
    _coin: string,
    _market: PerpMarket,
    _referencePrice: string,
    interactivity: { canAttempt: boolean },
  ) =>
    openOrders.map((item) => ({
      id: String(item.oid),
      price: market.formatOfficialPrice(item.displayPrice),
      qty: market.formatSize(item.size),
      label: "",
      tone: "sell" as const,
      editable: interactivity.canAttempt,
      cancellable: interactivity.canAttempt,
    })),
}));
vi.mock("./usePositionLine", () => ({ usePositionLine: () => null }));
vi.mock("./useTradeMarkers", () => ({ useTradeMarkers: () => ({}) }));

globalThis.ResizeObserver = class {
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
};

window.matchMedia = vi.fn().mockImplementation((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  addListener: vi.fn(),
  removeListener: vi.fn(),
  dispatchEvent: vi.fn(),
}));

function ChartAvailability() {
  const canShowChart = useCanShowTradeChart("perp");
  return <span data-testid="can-show-chart">{String(canShowChart)}</span>;
}

/** 冲掉 universe / 挂单首读与订阅建立（真时钟）。 */
async function flush(): Promise<void> {
  for (let tick = 0; tick < 3; tick += 1) {
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
  }
}

async function renderWidget(): Promise<void> {
  // 会话 + signer 走 `@sigla/account/testing`，真 `useTradingWriteEntryAction` / 折叠核照跑；
  // 门只经适配 Provider 摆成 spy（门态按 canAttempt 渲染期取，guard 计数仍可断）。
  // perps 读写全走真 hook + fake runtime（活跃市场 / mark / 挂单 / 撤单写口）。
  render(
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider create={() => [bindRuntime(perpsRuntimeSlot, perps)]}>
        <TestAccountProvider {...(tradingSigner ? { signer: tradingSigner } : {})}>
          <TradingWriteIntentAdapterProvider
            gateKind={canAttempt ? "Ready" : "Resolving"}
            guard={tradingIntentGuard}
            requestEnableTrading={() => undefined}
            connect={() => undefined}
          >
            <PerpChartBinding />
            <ChartAvailability />
            <TradeChartHost />
          </TradingWriteIntentAdapterProvider>
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
  await flush();
}

/** 真写动作的 `run()` 是 async：门拒后的「什么都没发生」要等微任务落完再断。 */
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  modifyMutate.mockReset();
  exchangeCancel.mockReset().mockResolvedValue(undefined);
  tradingIntentGuard.mockReset();
  tradingIntentGuard.mockReturnValue(true);
  canAttempt = true;
  tradingSigner = createTestTradingSigner({ exchange: { cancel: exchangeCancel } });
  openOrders = [];
  releaseWriteBlocked = undefined;
  queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  activePerpMarketStore.setState({ coin: "ETH", intent: "push" });
  perps = createTestPerpsRuntime({
    markets: [market, delistedMarket],
    assetCtxs: { ETH: markCtx("1650"), MATIC: markCtx("0.5") },
    info: { frontendOpenOrders: () => openOrders.map(orderWire) },
  });
});

afterEach(cleanup);

describe("PerpChartBinding trading-write gate", () => {
  it("NeedsEnableTrading 时 Quick Order 首次菜单意图不产生菜单状态", async () => {
    tradingIntentGuard.mockReturnValue(false);
    await renderWidget();

    fireEvent.click(screen.getByTestId("quick-order-point"));
    await settle();

    expect(tradingIntentGuard).toHaveBeenCalledOnce();
    expect(screen.queryByTestId("quick-order-menu")).toBeNull();
  });

  it("下架市场（SIGLA-863）：价格轴「+」关闭，快捷下单意图不过门也不产生菜单", async () => {
    activePerpMarketStore.setState({ coin: "MATIC", intent: "push" });
    await renderWidget();

    expect(screen.getByTestId("can-show-chart").textContent).toBe("false");
    expect(screen.getByTestId("plus-enabled").textContent).toBe("false");
    fireEvent.click(screen.getByTestId("quick-order-point"));

    expect(tradingIntentGuard).not.toHaveBeenCalled();
    expect(screen.queryByTestId("quick-order-menu")).toBeNull();
  });

  it("正常市场价格轴「+」按偏好开启", async () => {
    await renderWidget();

    expect(screen.getByTestId("can-show-chart").textContent).toBe("true");
    expect(screen.getByTestId("plus-enabled").textContent).toBe("true");
  });

  it("市场未解析时仍发布图表可见", async () => {
    // universe 首读挂住 ⇒ 真 useActiveMarket 恒 undefined（未解析）。
    perps.info.getPerpDexMultiverseDto = () => new Promise(() => undefined);
    await renderWidget();

    expect(screen.getByTestId("can-show-chart").textContent).toBe("true");
  });

  it("缺 signer 但可表达交易意图时订单线保持可发现", async () => {
    openOrders = [order()];
    tradingSigner = undefined;
    await renderWidget();

    expect(screen.getByTestId("line-editable").textContent).toBe("true");
    expect(screen.getByTestId("line-cancellable").textContent).toBe("true");
  });

  it.each([
    ["普通 Limit", "drag", order(), "drag-line", modifyMutate],
    [
      "独立 trigger",
      "drag",
      order({
        orderType: "Stop Market",
        triggerCondition: "Price below 1600",
        triggerPrice: "1600",
        tif: null,
      }),
      "drag-line",
      modifyMutate,
    ],
    ["普通 Limit", "cancel", order(), "cancel-line", exchangeCancel],
    [
      "独立 trigger",
      "cancel",
      order({
        orderType: "Stop Market",
        triggerCondition: "Price below 1600",
        triggerPrice: "1600",
        tif: null,
      }),
      "cancel-line",
      exchangeCancel,
    ],
  ])(
    "NeedsEnableTrading 时 %s 的 %s 保持权威订单线且不发 mutation",
    async (_kind, _actionLabel, current, action, mutation) => {
      openOrders = [current];
      canAttempt = false;
      tradingIntentGuard.mockReturnValue(false);
      await renderWidget();
      const authoritativePrice = market.formatOfficialPrice(current.displayPrice);
      const authoritativeQty = market.formatSize(current.size);

      fireEvent.click(screen.getByTestId(action));
      await settle();

      expect(screen.getByTestId("line-price").textContent).toBe(authoritativePrice);
      expect(screen.getByTestId("line-qty").textContent).toBe(authoritativeQty);
      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(mutation).not.toHaveBeenCalled();
    },
  );

  it("普通 Limit 改单 在 dispatch 前 readiness 失效会回滚且不发 mutation", async () => {
    openOrders = [order()];
    // 拖线有入口闸（放行）+ 写动作在 dispatch 时重验（失效）两道。
    tradingIntentGuard.mockReturnValueOnce(true).mockReturnValueOnce(false);
    await renderWidget();

    fireEvent.click(screen.getByTestId("drag-line"));

    // 第二次门重验现在在写动作的 run() 里，落在一个微任务后；断的还是同一件事。
    await waitFor(() => {
      expect(tradingIntentGuard).toHaveBeenCalledTimes(2);
    });
    // 先等改单 pending 真正提交到订单线，再放行写门拦下的回执，断它撤回乐观位置。
    await waitFor(() => expect(screen.getByTestId("line-status").textContent).toBe("pending"));
    act(() => releaseWriteBlocked?.());
    expect(screen.getByTestId("line-status").textContent).not.toBe("pending");
    expect(screen.getByTestId("line-price").textContent).toBe("1700.0");
    expect(modifyMutate).not.toHaveBeenCalled();
  });

  it("普通 Limit 撤单 门在 dispatch 时失效即不发 mutation", async () => {
    openOrders = [order()];
    tradingIntentGuard.mockReturnValue(false);
    await renderWidget();

    fireEvent.click(screen.getByTestId("cancel-line"));

    // 普通单撤单现在只有**一道**门——就在写动作的 dispatch 处（ADR-0108：run() 恒安全）。
    // 此前是「入口一道 + 最终一道」的双保险，而两道之间恰恰是壳自己拼的，正是本批要消灭的。
    await waitFor(() => {
      expect(tradingIntentGuard).toHaveBeenCalledTimes(1);
    });
    expect(exchangeCancel).not.toHaveBeenCalled();
  });
});
