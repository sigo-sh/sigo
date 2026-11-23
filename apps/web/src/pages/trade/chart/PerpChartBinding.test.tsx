// @vitest-environment jsdom
import type { JSX } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import {
  createTestTradingSigner,
  TEST_MASTER_ADDRESS,
  TestAccountProvider,
} from "@sigla/account/testing";
import { perpsRuntimeSlot, type AssetCtx, type OrderFields } from "@sigla/perps";
import {
  activePerpMarketStore,
  createTestPerpsRuntime,
  hlRejectError,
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

import { PerpChartBinding } from "./PerpChartBinding";
import { TradeChartHost } from "./TradeChartHost";

const modifyMutate = vi.fn();
// 撤单走真 `useCancelOrderActions`：写出去那一步落在测试 signer 的 SDK `cancel` 上。
const exchangeCancel = vi.fn();
const { toastErrorMock, toastLoadingMock, toastSuccessMock } = vi.hoisted(() => ({
  toastErrorMock: vi.fn(),
  toastLoadingMock: vi.fn(),
  toastSuccessMock: vi.fn(),
}));
const tradingIntentGuard = vi.fn();
const tradingIntentCanSubmit = vi.fn();
/** 当前账户挂单：真 `useOpenOrders` 经 fake runtime 读它（首读 HTTP，换帧走 {@link setOpenOrders}）。 */
let openOrders: Order[] = [];

/** universe 里的 ETH（fake runtime 按给出顺序编 assetIndex：唯一一个 = 0）。 */
const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 0,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

function order(overrides: Partial<OrderFields> = {}): Order {
  return new Order({
    oid: 42,
    coin: "ETH",
    side: "sell",
    limitPrice: "1564",
    size: "0",
    originalSize: "0",
    timestamp: 1,
    reduceOnly: true,
    orderType: "Take Profit Market",
    triggerCondition: "Price above 1700",
    triggerPrice: "1700",
    tif: null,
    isPositionTpsl: true,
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

const ETH_CTX: AssetCtx = {
  dayNtlVlm: "0",
  funding: "0",
  openInterest: "0",
  prevDayPx: "1650",
  markPx: "1650",
  midPx: "1650",
  oraclePx: "1650",
  premium: null,
};

let perps: TestPerpsRuntime;
let queryClient: QueryClient;

/** 换一帧挂单（WS `openOrders`，全 dex 聚合）；图表线替身同步读 {@link openOrders}。 */
async function setOpenOrders(next: Order[]): Promise<void> {
  openOrders = next;
  act(() =>
    perps.sdk.push(
      "openOrders",
      { user: TEST_MASTER_ADDRESS, dex: "ALL_DEXS" },
      { orders: next.map(orderWire) },
    ),
  );
  await flush();
}

vi.mock("@sigla/trade-settings", () => ({
  useQuickOrderPreferences: () => ({ enabled: false, plusEnabled: false }),
  useCandleColors: () => undefined,
}));

// host 只需要壳注入的主题 / 语言，两者与本票断言无关，钉成常量免去起真 store。
vi.mock("@/platform/theme/theme", () => ({
  useThemeStore: (selector: (s: { theme: string }) => unknown) => selector({ theme: "dark" }),
}));
vi.mock("@/platform/i18n/localeStore", () => ({
  useLocaleLang: () => "en-US",
}));

vi.mock("@sigla/uikit/ui/sonner", () => ({
  toast: {
    error: toastErrorMock,
    loading: toastLoadingMock,
    success: toastSuccessMock,
    dismiss: vi.fn(),
  },
}));

vi.mock("@sigla/widgets/tradingview", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/widgets/tradingview")>()),
  encodeChartTicker: (namespace: string, symbol: string) => `${namespace}:${symbol}`,
  // host 在符号发布前渲染它；本文件断言的是挂单投影，占位长相另有专测。
  TradingViewLoading: () => null,
  LazyTradingViewKlineWidget: (props: {
    orderLines: ReadonlyArray<{
      price: string;
      label: string;
      status?: "pending";
      editable: boolean;
      cancellable: boolean;
    }>;
    onOrderLineMove: (payload: { lineId: string; rawPrice: number }) => void;
    onOrderLineCancel: (payload: { lineId: string }) => void;
  }) => (
    <div>
      <span data-testid="displayed-order-line-price">{props.orderLines[0]?.price}</span>
      <span data-testid="displayed-order-line-prices">
        {props.orderLines.map((line) => line.price).join(",")}
      </span>
      <span data-testid="displayed-order-line-label">{props.orderLines[0]?.label}</span>
      <span data-testid="displayed-order-line-status">{props.orderLines[0]?.status}</span>
      <span data-testid="displayed-order-line-editable">
        {String(props.orderLines[0]?.editable)}
      </span>
      <span data-testid="displayed-order-line-cancellable">
        {String(props.orderLines[0]?.cancellable)}
      </span>
      <button
        type="button"
        data-testid="drag-order-line"
        onClick={() => {
          props.onOrderLineMove({ lineId: "42", rawPrice: 1800 });
        }}
      >
        drag
      </button>
      <button
        type="button"
        data-testid="close-order-line"
        onClick={() => {
          props.onOrderLineCancel({ lineId: "42" });
        }}
      >
        close
      </button>
    </div>
  ),
}));

// 导航记忆读路由参数，本测试不挂 router。
vi.mock("../useRememberTradeMarket", () => ({ useRememberTradeMarket: () => undefined }));
vi.mock("./quick-order/QuickOrderController", () => ({
  QuickOrderController: () => null,
}));

vi.mock("./useModifyOrderLine", () => ({
  useModifyOrderLine: () => ({
    isPending: false,
    variables: undefined,
    mutate: (vars: unknown, options: { onSuccess?: (result: { status: string }) => void }) => {
      if (!tradingIntentGuard()) {
        options.onSuccess?.({ status: "writeBlocked" });
        return;
      }
      modifyMutate(vars, options);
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
      qty: "",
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

/**
 * 绑定件发布符号 / 叠加层，常驻 host 渲染——本票拆开后两者必须一起挂才是完整通路。
 * 刻意用工厂函数而非组件：包成组件会被 React Compiler 记忆化成同一个 element，
 * rerender 时整棵子树 bail out，测不到「挂单投影变了」。
 */
function tradeChartTree(): JSX.Element {
  // 会话 + signer 走 `@sigla/account/testing`，真 `useTradingWriteEntryAction` / 折叠核照跑；
  // 门只经适配 Provider 摆成 spy（门态按 tradingIntentCanSubmit 渲染期取，guard 计数仍可断）。
  // perps 读写全走真 hook + fake runtime（活跃市场 / mark / 挂单 / 撤单写口）。
  return (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider create={() => [bindRuntime(perpsRuntimeSlot, perps)]}>
        <TestAccountProvider
          signer={createTestTradingSigner({ exchange: { cancel: exchangeCancel } })}
        >
          <TradingWriteIntentAdapterProvider
            gateKind={tradingIntentCanSubmit() ? "Ready" : "NeedsEnableTrading"}
            guard={tradingIntentGuard}
            requestEnableTrading={() => undefined}
            connect={() => undefined}
          >
            <PerpChartBinding />
            <TradeChartHost />
          </TradingWriteIntentAdapterProvider>
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

/** 真写动作的 `run()` 是 async：门拒后的「什么都没发生」要等微任务落完再断。 */
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

/** 冲掉 universe / 挂单首读与订阅建立（真时钟）。 */
async function flush(): Promise<void> {
  for (let tick = 0; tick < 3; tick += 1) {
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
  }
}

async function renderWidget() {
  const view = render(tradeChartTree());
  await flush();
  return view;
}

function expectCancelLifecycleNotStarted(): void {
  expect(exchangeCancel).not.toHaveBeenCalled();
  expect(toastLoadingMock).not.toHaveBeenCalled();
  expect(toastSuccessMock).not.toHaveBeenCalled();
  expect(toastErrorMock).not.toHaveBeenCalled();
}

beforeEach(() => {
  modifyMutate.mockReset();
  exchangeCancel.mockReset().mockResolvedValue(undefined);
  queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  activePerpMarketStore.setState({ coin: "ETH", intent: "push" });
  perps = createTestPerpsRuntime({
    markets: [market],
    assetCtxs: { ETH: ETH_CTX },
    info: { frontendOpenOrders: () => openOrders.map(orderWire) },
  });
  toastErrorMock.mockReset();
  toastLoadingMock.mockReset().mockReturnValue("cancel-toast");
  toastSuccessMock.mockReset();
  tradingIntentGuard.mockReset();
  tradingIntentGuard.mockReturnValue(true);
  tradingIntentCanSubmit.mockReset();
  tradingIntentCanSubmit.mockReturnValue(true);
});

afterEach(cleanup);

describe("PerpChartBinding order-line modification", () => {
  it("NeedsEnableTrading 时 TP/SL 拖线不打开原确认窗也不改单", async () => {
    openOrders = [order()];
    tradingIntentGuard.mockReturnValue(false);
    await renderWidget();

    fireEvent.click(screen.getByTestId("drag-order-line"));
    await settle();

    expect(tradingIntentGuard).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(modifyMutate).not.toHaveBeenCalled();
  });

  it("TP/SL 拖线先弹确认，确认后才提交修改", async () => {
    openOrders = [order()];
    await renderWidget();

    fireEvent.click(screen.getByTestId("drag-order-line"));

    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(modifyMutate).not.toHaveBeenCalled();
    expect(screen.getByText("Confirm TP/SL modification")).toBeTruthy();
    expect(screen.getByText("1,700.0")).toBeTruthy();
    expect(screen.getByText("1,800")).toBeTruthy();
    expect(screen.getByTestId("displayed-order-line-price").textContent).toBe("1800");

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    expect(modifyMutate).toHaveBeenCalledOnce();
    expect(modifyMutate.mock.calls[0]?.[0]).toMatchObject({
      market,
      order: openOrders[0],
      rawPrice: 1800,
      markPrice: "1650",
    });
    expect(screen.getByTestId("displayed-order-line-price").textContent).toBe("1800");
    expect(screen.getByTestId("displayed-order-line-status").textContent).toBe("pending");
    expect(screen.getByTestId("displayed-order-line-label").textContent).toBe(
      "TP 1,800.0 · Submitting…",
    );
    expect(screen.getByTestId("displayed-order-line-editable").textContent).toBe("false");
    expect(screen.getByTestId("displayed-order-line-cancellable").textContent).toBe("false");
  });

  it("TP/SL 改单提交中即使权威挂单投影短暂缺席也保留目标价线", async () => {
    openOrders = [order()];
    const view = await renderWidget();

    fireEvent.click(screen.getByTestId("drag-order-line"));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));

    await setOpenOrders([]);
    view.rerender(tradeChartTree());

    expect(screen.getByTestId("displayed-order-line-price").textContent).toBe("1800");
    expect(screen.getByTestId("displayed-order-line-status").textContent).toBe("pending");
  });

  it("改单后的新订单投影出现时只保留一条目标价线", async () => {
    openOrders = [order()];
    const view = await renderWidget();

    fireEvent.click(screen.getByTestId("drag-order-line"));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));

    await setOpenOrders([
      order(),
      order({
        oid: 43,
        timestamp: 2,
        triggerCondition: "Price above 1800",
        triggerPrice: "1800",
      }),
    ]);
    view.rerender(tradeChartTree());

    const prices = screen.getByTestId("displayed-order-line-prices").textContent?.split(",");
    expect(prices).toEqual(["1700.0", "1800"]);
    expect(prices?.filter((price) => price === "1800")).toHaveLength(1);
  });

  it("TP/SL 改单失败时回到权威原价并恢复交互", async () => {
    openOrders = [order()];
    await renderWidget();

    fireEvent.click(screen.getByTestId("drag-order-line"));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    const options = modifyMutate.mock.calls[0]?.[1] as { onError: (error: Error) => void };
    act(() => options.onError(new Error("modify failed")));

    expect(screen.getByTestId("displayed-order-line-price").textContent).toBe("1700.0");
    expect(screen.getByTestId("displayed-order-line-status").textContent).toBe("");
    expect(screen.getByTestId("displayed-order-line-editable").textContent).toBe("true");
    expect(screen.getByTestId("displayed-order-line-cancellable").textContent).toBe("true");
  });

  it("取消 TP/SL 拖线确认时不提交修改", async () => {
    openOrders = [order()];
    await renderWidget();

    fireEvent.click(screen.getByTestId("drag-order-line"));
    const cancel = await screen.findByRole("button", { name: "Cancel" });
    expect(screen.getByTestId("displayed-order-line-price").textContent).toBe("1800");
    fireEvent.click(cancel);

    expect(modifyMutate).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByTestId("displayed-order-line-price").textContent).toBe("1700.0");
  });

  it("TP/SL 拖线确认前 readiness 失效会关闭原流程且不改单", async () => {
    openOrders = [order()];
    await renderWidget();
    fireEvent.click(screen.getByTestId("drag-order-line"));
    tradingIntentCanSubmit.mockReturnValue(false);
    tradingIntentGuard.mockReturnValue(false);

    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));

    // 确认后的门重验现在在写动作的 run() 里，落在一个微任务后；断的还是同一件事。
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
    expect(tradingIntentGuard).toHaveBeenCalledTimes(2);
    expect(modifyMutate).not.toHaveBeenCalled();
  });

  it("普通 Limit 拖线保持直接提交", async () => {
    openOrders = [
      order({
        limitPrice: "1700",
        size: "0.5",
        originalSize: "0.5",
        reduceOnly: false,
        orderType: "Limit",
        triggerCondition: "N/A",
        triggerPrice: "0",
        tif: "Gtc",
        isPositionTpsl: false,
      }),
    ];
    await renderWidget();

    fireEvent.click(screen.getByTestId("drag-order-line"));

    await waitFor(() => expect(modifyMutate).toHaveBeenCalledOnce());
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("普通 Limit 改单成功时显示官方终态文案", async () => {
    openOrders = [order({ orderType: "Limit", triggerCondition: "N/A", triggerPrice: "0" })];
    await renderWidget();

    fireEvent.click(screen.getByTestId("drag-order-line"));
    await waitFor(() => expect(modifyMutate).toHaveBeenCalledOnce());
    const options = modifyMutate.mock.calls[0]?.[1] as {
      onSuccess: (result: { status: "modified" }) => void;
    };
    act(() => options.onSuccess({ status: "modified" }));

    expect(toastSuccessMock).toHaveBeenCalledWith("Modified order");
  });

  it("fixed-size TP/SL 即使 isPositionTpsl=false，拖线仍消费统一 gate", async () => {
    openOrders = [order({ isPositionTpsl: false, size: "0.2", originalSize: "0.2" })];
    tradingIntentGuard.mockReturnValue(false);
    await renderWidget();

    fireEvent.click(screen.getByTestId("drag-order-line"));
    await settle();

    expect(tradingIntentGuard).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(modifyMutate).not.toHaveBeenCalled();
  });

  it("独立 trigger 拖线与最终确认均消费统一 gate", async () => {
    openOrders = [order({ isPositionTpsl: false, reduceOnly: false })];
    await renderWidget();

    fireEvent.click(screen.getByTestId("drag-order-line"));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));

    expect(tradingIntentGuard).toHaveBeenCalledTimes(2);
    expect(modifyMutate).toHaveBeenCalledOnce();
  });

  it("TP/SL Close 确认后在 ack 前后显示 Canceling → Canceled order", async () => {
    openOrders = [order()];
    await renderWidget();

    fireEvent.click(screen.getByTestId("close-order-line"));

    expect(await screen.findByText("Cancel TP/SL order?")).toBeTruthy();
    expectCancelLifecycleNotStarted();

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    expect(toastLoadingMock).toHaveBeenCalledWith("Canceling");
    await waitFor(() =>
      expect(exchangeCancel).toHaveBeenCalledWith({ cancels: [{ a: 0, o: 42 }] }),
    );
    await waitFor(() => {
      expect(toastSuccessMock).toHaveBeenCalledWith("Canceled order", {
        id: "cancel-toast",
      });
    });
  });

  it("TP/SL Close 失败时原地落 error toast", async () => {
    exchangeCancel.mockRejectedValue(hlRejectError("protocol failed"));
    openOrders = [order()];
    await renderWidget();

    fireEvent.click(screen.getByTestId("close-order-line"));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith("protocol failed", { id: "cancel-toast" });
    });
    expect(toastSuccessMock).not.toHaveBeenCalled();
  });

  it("NeedsEnableTrading 时 TP/SL Close 不打开原确认窗也不撤单", async () => {
    openOrders = [order()];
    tradingIntentGuard.mockReturnValue(false);
    await renderWidget();

    fireEvent.click(screen.getByTestId("close-order-line"));
    await settle();

    expect(tradingIntentGuard).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expectCancelLifecycleNotStarted();
  });

  it("TP/SL Close 确认前 readiness 失效会关闭原流程且不撤单", async () => {
    openOrders = [order()];
    const view = await renderWidget();
    fireEvent.click(screen.getByTestId("close-order-line"));
    await screen.findByRole("alertdialog");
    tradingIntentCanSubmit.mockReturnValue(false);
    tradingIntentGuard.mockReturnValue(false);
    // 门态失效经写门 Provider 重渲下发（真 `useCancelOrderActions` 渲染期读门）。
    view.rerender(tradeChartTree());

    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(tradingIntentGuard).toHaveBeenCalledTimes(2);
    expectCancelLifecycleNotStarted();
  });

  it("取消 TP/SL Close 确认时不撤单", async () => {
    openOrders = [order()];
    await renderWidget();

    fireEvent.click(screen.getByTestId("close-order-line"));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    expectCancelLifecycleNotStarted();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("普通 Limit Close 在 ack 前后显示 Canceling → Canceled order", async () => {
    openOrders = [
      order({
        orderType: "Limit",
        triggerCondition: "N/A",
        triggerPrice: "0",
        tif: "Gtc",
        isPositionTpsl: false,
      }),
    ];
    await renderWidget();

    fireEvent.click(screen.getByTestId("close-order-line"));

    expect(toastLoadingMock).toHaveBeenCalledWith("Canceling");
    await waitFor(() =>
      expect(exchangeCancel).toHaveBeenCalledWith({ cancels: [{ a: 0, o: 42 }] }),
    );
    await waitFor(() => {
      expect(toastSuccessMock).toHaveBeenCalledWith("Canceled order", {
        id: "cancel-toast",
      });
    });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("普通 Limit Close 失败时原地落 error toast", async () => {
    exchangeCancel.mockRejectedValue(hlRejectError("protocol failed"));
    openOrders = [
      order({
        orderType: "Limit",
        triggerCondition: "N/A",
        triggerPrice: "0",
        tif: "Gtc",
        isPositionTpsl: false,
      }),
    ];
    await renderWidget();

    fireEvent.click(screen.getByTestId("close-order-line"));

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith("protocol failed", { id: "cancel-toast" });
    });
    expect(toastSuccessMock).not.toHaveBeenCalled();
  });

  it("fixed-size TP/SL 即使 isPositionTpsl=false，Close 仍消费统一 gate", async () => {
    openOrders = [order({ isPositionTpsl: false, size: "0.2", originalSize: "0.2" })];
    tradingIntentGuard.mockReturnValue(false);
    await renderWidget();

    fireEvent.click(screen.getByTestId("close-order-line"));
    await settle();

    expect(tradingIntentGuard).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expectCancelLifecycleNotStarted();
  });

  it("独立 trigger Close 与最终确认均消费统一 gate", async () => {
    openOrders = [order({ isPositionTpsl: false, reduceOnly: false })];
    await renderWidget();

    fireEvent.click(screen.getByTestId("close-order-line"));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));

    expect(tradingIntentGuard).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(exchangeCancel).toHaveBeenCalledOnce());
    expect(toastLoadingMock).toHaveBeenCalledWith("Canceling");
  });
});
