// @vitest-environment jsdom
/**
 * OpenOrdersView 渲染契约（还原设计稿 + 官方单表）：永续 / 现货 / outcome 同一张表；perps 行
 * Direction 含 Close 变体 + 涨跌色、Order Value、Type / Reduce Only / Time、改单与附带 TP/SL；
 * spot / outcome 行买卖方向 + 不适用格 `--` + 各自撤单动作；只读视角无任何写入口。
 * perps / spot / outcome 撤单与 perps / spot 切市场走真 hook（fake perps / spot / outcome runtime + 测试 signer，
 * 断言落在 SDK 写口与活跃市场 store）；
 * 改单 hook 在壳本地 `./useModifyOrder` / `./useModifySpotOrder` 边界 mock（spot 可改判据取真实现）。
 */
import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { outcomeRuntimeSlot, type OutcomeMarket } from "@sigla/outcome";
import { createTestOutcomeRuntime, OutcomeOpenOrder } from "@sigla/outcome/testing";
import { perpsRuntimeSlot, type OrderFields } from "@sigla/perps";
import {
  activePerpMarketStore,
  createTestPerpsRuntime,
  encodeChaseCloid,
  hlRejectError,
  Order,
  PerpMarket,
  selectPerpMarket,
} from "@sigla/perps/testing";
import type { AccountOpenOrderRow } from "@sigla/portfolio";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot, type SpotMarket, type SpotOpenOrderFields } from "@sigla/spot";
import {
  activeSpotMarketStore,
  createTestSpotRuntime,
  DEFAULT_SPOT_COIN,
  selectSpotMarket,
  SpotOpenOrder,
} from "@sigla/spot/testing";

import {
  cleanup,
  fireEvent,
  render as renderWithI18n,
  screen,
  waitFor,
  within,
} from "@/platform/i18n/renderWithI18n.fixture";

import { OpenOrdersView as OpenOrdersViewSubject, ReadOnlyOpenOrdersView } from "./OpenOrdersView";

/** 宿主不高亮任何列（行序由上游排好）；点列头回调只在排序用例里断言。 */
const NO_SORTING = { ordering: null, onOrderingChange: () => undefined };

// uikit Table 用 useIsMobile → window.matchMedia（jsdom 无，需 stub）。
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

const openOrdersMock = vi.fn();
const guardMock = vi.fn();
// perps / spot 撤单走真 `useCancel*OrderActions`：写出去那一步落在测试 signer 的 SDK `cancel` 上。
const exchangeCancel = vi.fn();
const { submitToastErrorMock, submitToastLoadingMock, submitToastSuccessMock } = vi.hoisted(() => ({
  submitToastErrorMock: vi.fn(),
  submitToastLoadingMock: vi.fn(),
  submitToastSuccessMock: vi.fn(),
}));
let canAttempt = true;
let canSubmit = true;
const modifyMock = {
  submit: vi.fn(),
  isPending: false,
  pendingOid: undefined as number | undefined,
  awaitingOid: undefined as number | undefined,
  isAwaitingConfirmation: (oid: number) => modifyMock.awaitingOid === oid,
};
const modifySpotMock = {
  submit: vi.fn(),
  pendingOid: undefined as number | undefined,
  awaitingOid: undefined as number | undefined,
  isAwaitingConfirmation: (oid: number) => modifySpotMock.awaitingOid === oid,
};
const perpMarket = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

vi.mock("./useModifyOrder", () => ({
  useModifyOrder: () => ({
    ...modifyMock,
    submit: (vars: unknown, onDone?: () => void) => {
      if (guardMock()) modifyMock.submit(vars, onDone);
      else onDone?.();
    },
  }),
}));

vi.mock("./useModifySpotOrder", async (importActual) => {
  const actual = await importActual<typeof import("./useModifySpotOrder")>();
  return {
    // 可改判据（非 limit / Chase 腿 / tif 不可回传不出铅笔）取真实现；提交仍在壳边界替换。
    useModifySpotOrder: () => ({
      ...modifySpotMock,
      canModify: actual.useModifySpotOrder().canModify,
      submit: (vars: unknown, onDone?: () => void) => {
        if (guardMock()) modifySpotMock.submit(vars, onDone);
        else onDone?.();
      },
    }),
  };
});

vi.mock("sonner", () => ({
  toast: {
    error: submitToastErrorMock,
    loading: submitToastLoadingMock,
    success: submitToastSuccessMock,
  },
}));

function order(overrides: Partial<OrderFields> = {}): Order {
  return new Order({
    oid: 1,
    coin: "ETH",
    side: "sell",
    limitPrice: "2000",
    size: "0.1",
    originalSize: "0.1",
    timestamp: new Date(2026, 5, 10, 18, 30, 30).getTime(),
    reduceOnly: false,
    orderType: "Limit",
    triggerCondition: "N/A",
    triggerPrice: "0",
    tif: "Gtc",
    isPositionTpsl: false,
    ...overrides,
  });
}

function perpRow(o: Order): AccountOpenOrderRow {
  return {
    type: "perps",
    side: o.side,
    marketKey: `perp:${perpMarket.coin}`,
    marketLabel: perpMarket.displayName,
    order: o,
    market: perpMarket,
  };
}

/**
 * perps / spot 写动作 hook 跑真实现：平台 + fake perps / spot runtime 内联在调用点（不抽包装组件，React Compiler 会 memo 子元素）。
 * 账户走 `TestAccountProvider`（预置 signer）；写门经真 `TradingWriteIntentAdapterProvider` 注入，
 * 门态按 `canAttempt` / `canSubmit` 折（Resolving / Ready / NeedsEnableTrading），`guard` 落在 `guardMock`——
 * 纯折叠核（createTradingWriteAction）与入口动作 `useTradingWriteEntryAction` 都是**真的**。
 */
function render(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return renderWithI18n(
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          // perp 价格格式化的参考价取 mid（ETH 1904.7）。
          bindRuntime(
            perpsRuntimeSlot,
            createTestPerpsRuntime({ markets: [perpMarket], mids: { ETH: "1904.7" } }),
          ),
          bindRuntime(spotRuntimeSlot, createTestSpotRuntime()),
          bindRuntime(outcomeRuntimeSlot, createTestOutcomeRuntime()),
        ]}
      >
        <TestAccountProvider
          signer={createTestTradingSigner({ exchange: { cancel: exchangeCancel } })}
        >
          <TradingWriteIntentAdapterProvider
            gateKind={!canAttempt ? "Resolving" : canSubmit ? "Ready" : "NeedsEnableTrading"}
            guard={guardMock}
            requestEnableTrading={vi.fn()}
            connect={vi.fn()}
          >
            {ui}
          </TradingWriteIntentAdapterProvider>
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
}

function OpenOrdersView() {
  const query = openOrdersMock() as { readonly data?: ReadonlyArray<Order> };
  return (
    <OpenOrdersViewSubject
      read={{ kind: "ready", rows: [] }}
      {...NO_SORTING}
      rows={(query.data ?? []).map(perpRow)}
    />
  );
}

describe("OpenOrdersView", () => {
  beforeEach(() => {
    canAttempt = true;
    canSubmit = true;
    guardMock.mockReset().mockImplementation(() => canSubmit);
    exchangeCancel.mockReset().mockResolvedValue(undefined);
    submitToastErrorMock.mockReset();
    submitToastLoadingMock.mockReset().mockReturnValue("cancel-toast");
    submitToastSuccessMock.mockReset();
    modifyMock.isPending = false;
    modifyMock.pendingOid = undefined;
    modifyMock.awaitingOid = undefined;
    modifyMock.submit.mockClear();
  });
  afterEach(cleanup);

  it("无挂单 → 保留完整表头并在表体显示官方空态文案", () => {
    openOrdersMock.mockReturnValue({ data: [] });
    render(<OpenOrdersView />);

    const table = screen.getByRole("table");
    const tableQueries = within(table);
    expect(tableQueries.getAllByRole("columnheader")).toHaveLength(12);
    for (const title of [
      "Time",
      "Type",
      "Market",
      "Direction",
      "Size",
      "Original Size",
      "Order Value",
      "Price",
      "Reduce Only",
      "Trigger Conditions",
      "TP/SL",
    ]) {
      expect(tableQueries.getByRole("columnheader", { name: title })).toBeTruthy();
    }
    expect(tableQueries.getAllByRole("button")).toHaveLength(8);
    for (const title of ["Reduce Only", "Trigger Conditions", "TP/SL"]) {
      expect(
        within(tableQueries.getByRole("columnheader", { name: title })).queryByRole("button"),
      ).toBeNull();
    }

    const empty = tableQueries.getByTestId("orders-empty");
    expect(empty.textContent).toBe("No open orders yet");
    expect(empty.closest("td")?.colSpan).toBe(12);
    expect(tableQueries.getAllByRole("row")).toHaveLength(2);
  });

  it("上一次改单结果未确认 → 该行铅笔关掉，不给「按了也没发」的假入口（SIGLA-514）", () => {
    openOrdersMock.mockReturnValue({ data: [order({ oid: 7 })] });
    modifyMock.awaitingOid = 7;
    render(<OpenOrdersView />);

    // 内核那边 `isPending` 刻意不含未确认态（否则按钮要转 30 秒圈），故表格必须自己消费
    // `isAwaitingConfirmation`——不消费的话按钮一直可点，每按一次只是静默回放同一个 unknown。
    expect(screen.getByTestId("order-px-edit").hasAttribute("disabled")).toBe(true);
    expect(screen.getByTestId("order-sz-edit").hasAttribute("disabled")).toBe(true);
  });

  it("Chase 腿（按 cloid 解码判）Type 印 Chase，Size/Price 铅笔全关，Cancel 仍在（SIGLA-1316）", () => {
    const startedAt = Date.UTC(2026, 0, 2);
    const cloid = encodeChaseCloid({
      startedAt,
      nonce: 1,
      totalSize: "0.1",
      szDecimals: perpMarket.szDecimals,
      reduceOnly: false,
      legIndex: 0,
    });
    openOrdersMock.mockReturnValue({ data: [order({ cloid, timestamp: startedAt + 1_000 })] });
    render(<OpenOrdersView />);

    expect(screen.getByTestId("order-type").textContent).toBe("Chase");
    expect(screen.queryByTestId("order-sz-edit")).toBeNull();
    expect(screen.queryByTestId("order-px-edit")).toBeNull();
    expect(screen.getByTestId("order-cancel-btn")).toBeTruthy();
  });

  it("活动排序列暴露方向并把表头点击交给共享偏好契约", () => {
    const onOrderingChange = vi.fn();
    render(
      <OpenOrdersViewSubject
        read={{ kind: "ready", rows: [] }}
        rows={[]}
        ordering={{ column: "price", direction: "asc" }}
        onOrderingChange={onOrderingChange}
      />,
    );

    expect(screen.getByRole("columnheader", { name: "Price" }).getAttribute("aria-sort")).toBe(
      "ascending",
    );
    fireEvent.click(screen.getByRole("button", { name: "Price" }));
    expect(onOrderingChange).toHaveBeenCalledWith("price");
  });

  it("可排序列按列 id 交出排序键（与 sortOpenOrderRows 同名），不随列序下标错位", () => {
    const onOrderingChange = vi.fn();
    render(
      <OpenOrdersViewSubject
        read={{ kind: "ready", rows: [] }}
        ordering={null}
        rows={[]}
        onOrderingChange={onOrderingChange}
      />,
    );

    for (const [title, column] of [
      ["Time", "time"],
      ["Type", "type"],
      ["Market", "market"],
      ["Direction", "direction"],
      ["Size", "size"],
      ["Original Size", "originalSize"],
      ["Order Value", "orderValue"],
      ["Price", "price"],
    ] as const) {
      fireEvent.click(screen.getByRole("button", { name: title }));
      expect(onOrderingChange).toHaveBeenLastCalledWith(column);
    }
    expect(onOrderingChange).toHaveBeenCalledTimes(8);
  });

  it("Market 单元格显示 canonical 名称、按方向着色，并可切换到对应 perp market", () => {
    openOrdersMock.mockReturnValue({ data: [order()] });
    render(<OpenOrdersView />);

    expect(screen.getByRole("columnheader", { name: "Market" })).toBeTruthy();
    const marketButton = screen.getByRole("button", { name: "Switch to ETH" });
    expect(marketButton.textContent).toBe("ETH");
    // 默认夹具是 sell 单 → 跌色
    expect(marketButton.classList.contains("text-short")).toBe(true);

    // 先把活跃市场摆在别处，点击后必须切到本行 coin（真 active-market store）。
    selectPerpMarket("BTC");
    fireEvent.click(marketButton);

    expect(activePerpMarketStore.getState().coin).toBe("ETH");
  });

  it("sell 非 reduceOnly → Direction Short（跌色 text-short）", () => {
    openOrdersMock.mockReturnValue({ data: [order({ side: "sell" })] });
    render(<OpenOrdersView />);
    const side = screen.getByTestId("order-side");
    expect(side.textContent).toContain("Short");
    expect(side.querySelector(".text-short")).toBeTruthy();
  });

  it("buy + reduceOnly → Direction Close Short（涨色 text-long）", () => {
    openOrdersMock.mockReturnValue({ data: [order({ side: "buy", reduceOnly: true })] });
    render(<OpenOrdersView />);
    const side = screen.getByTestId("order-side");
    expect(side.textContent).toContain("Close Short");
    expect(side.querySelector(".text-long")).toBeTruthy();
  });

  it("Order Value = price×originalSize，带 USDC；Type / Reduce Only / Time 还原", () => {
    openOrdersMock.mockReturnValue({
      data: [order({ limitPrice: "2000", size: "0.1", originalSize: "0.1" })],
    });
    render(<OpenOrdersView />);
    expect(within(screen.getByTestId("order-value")).getByText(/200\.00/)).toBeTruthy();
    expect(screen.getByTestId("order-value").textContent).toContain("USDC");
    expect(screen.getByTestId("order-type").textContent).toBe("Limit");
    expect(screen.getByTestId("order-reduce").textContent).toBe("No");
    expect(screen.getByTestId("order-time").textContent).toBe("06/10/2026, 18:30:30");
  });

  it("部分成交单的 Order Value 按原始量算，不随剩余量递减（对齐 HL）", () => {
    openOrdersMock.mockReturnValue({
      data: [order({ limitPrice: "2435.6", size: "0.2327", originalSize: "0.5" })],
    });
    render(<OpenOrdersView />);
    expect(within(screen.getByTestId("order-value")).getByText(/1,217\.80/)).toBeTruthy();
  });

  it.each([
    {
      orderType: "Limit",
      triggerCondition: "N/A",
      limitPrice: "1750",
      size: "0.0133",
      expected: "23.28",
    },
    {
      orderType: "Limit",
      triggerCondition: "N/A",
      limitPrice: "1825",
      size: "0.0083",
      expected: "15.15",
    },
    {
      orderType: "Stop Limit",
      triggerCondition: "Price below 1800",
      limitPrice: "1912.9",
      size: "0.01",
      expected: "19.13",
    },
    {
      orderType: "Stop Limit",
      triggerCondition: "Price above 1800",
      limitPrice: "1915.5",
      size: "0.01",
      expected: "19.16",
    },
  ])(
    "$orderType 的 $size × $limitPrice 按官方口径四舍五入为 $expected USDC",
    ({ orderType, triggerCondition, limitPrice, size, expected }) => {
      openOrdersMock.mockReturnValue({
        data: [
          order({
            orderType,
            triggerCondition,
            triggerPrice: "1800",
            limitPrice,
            size,
            originalSize: size,
          }),
        ],
      });

      render(<OpenOrdersView />);

      expect(screen.getByRole("cell", { name: `${expected}USDC` })).toBeTruthy();
    },
  );

  it.each([
    ["Stop Market", "buy"],
    ["Stop Market", "sell"],
    ["Take Profit Market", "buy"],
    ["Take Profit Market", "sell"],
  ] as const)("%s %s fixed-size：Price 与 Order Value 均显示 Market", (orderType, side) => {
    openOrdersMock.mockReturnValue({
      data: [
        order({
          orderType,
          side,
          triggerCondition: "Price below 1800",
          triggerPrice: "1800",
          limitPrice: "1912.9",
          size: "0.01",
        }),
      ],
    });

    render(<OpenOrdersView />);

    expect(screen.getByTestId("order-px").textContent).toBe("Market");
    expect(screen.getByTestId("order-value").textContent).toBe("Market");
  });

  it("点 Cancel 显示单笔撤单成功反馈", async () => {
    openOrdersMock.mockReturnValue({ data: [order({ oid: 42 })] });
    render(<OpenOrdersView />);

    fireEvent.click(screen.getByTestId("order-cancel-btn"));

    expect(submitToastLoadingMock).toHaveBeenCalledWith("Canceling");
    // perp asset = 主 DEX assetIndex，按 oid 撤。
    await waitFor(() =>
      expect(exchangeCancel).toHaveBeenCalledWith({ cancels: [{ a: 1, o: 42 }] }),
    );
    await waitFor(() => {
      expect(submitToastSuccessMock).toHaveBeenCalledWith("Canceled order", {
        id: "cancel-toast",
      });
    });
  });

  it("点 Cancel 失败时原地落 error toast", async () => {
    exchangeCancel.mockRejectedValue(hlRejectError("request failed"));
    openOrdersMock.mockReturnValue({ data: [order({ oid: 42 })] });
    render(<OpenOrdersView />);

    fireEvent.click(screen.getByTestId("order-cancel-btn"));

    await waitFor(() => {
      expect(submitToastErrorMock).toHaveBeenCalledWith("request failed", { id: "cancel-toast" });
    });
    expect(submitToastSuccessMock).not.toHaveBeenCalled();
  });

  it("NeedsEnableTrading 时 Cancel 保持可发现，只打开统一说明窗且不撤单", () => {
    canSubmit = false;
    openOrdersMock.mockReturnValue({ data: [order({ oid: 42 })] });
    render(<OpenOrdersView />);

    const cancelButton = screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement;
    expect(cancelButton.disabled).toBe(false);
    fireEvent.click(cancelButton);

    expect(guardMock).toHaveBeenCalledOnce();
    expect(submitToastLoadingMock).not.toHaveBeenCalled();
  });

  it("gate 不可尝试时 Cancel 保留标签但禁用，所有激活方式都不进入写路径", () => {
    canAttempt = false;
    canSubmit = false;
    openOrdersMock.mockReturnValue({ data: [order({ oid: 42 })] });
    render(<OpenOrdersView />);

    const cancelButton = screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement;
    expect(cancelButton.disabled).toBe(true);

    fireEvent.click(cancelButton);
    cancelButton.click();
    fireEvent.keyDown(cancelButton, { key: "Enter" });
    fireEvent.keyUp(cancelButton, { key: "Enter" });

    expect(guardMock).not.toHaveBeenCalled();
    expect(exchangeCancel).not.toHaveBeenCalled();
    expect(submitToastLoadingMock).not.toHaveBeenCalled();
    expect(submitToastSuccessMock).not.toHaveBeenCalled();
    expect(submitToastErrorMock).not.toHaveBeenCalled();
  });

  it("撤单请求进行中时保持业务禁用", async () => {
    // 写口挂住不回：请求一直在路上。
    exchangeCancel.mockImplementation(() => new Promise(() => undefined));
    openOrdersMock.mockReturnValue({ data: [order({ oid: 42 })] });
    render(<OpenOrdersView />);
    const cancelButton = screen.getByTestId("order-cancel-btn") as HTMLButtonElement;
    fireEvent.click(cancelButton);
    await waitFor(() => expect(cancelButton.disabled).toBe(true));
    // 进行中文案与 spot / outcome 行同一句。
    expect(cancelButton.textContent).toBe("Canceling…");
  });

  it("普通 limit 单：Size/Price 铅笔可点", () => {
    openOrdersMock.mockReturnValue({ data: [order()] });
    render(<OpenOrdersView />);
    expect(screen.getByTestId("order-sz-edit")).toBeTruthy();
    expect(screen.getByTestId("order-px-edit")).toBeTruthy();
  });

  // 逐格对齐官方实测矩阵（SIGLA-195）：Limit 变体两支铅笔，Market 变体只有 Size。
  it.each([
    { orderType: "Stop Limit", price: true },
    { orderType: "Stop Market", price: false },
    { orderType: "Take Profit Limit", price: true },
    { orderType: "Take Profit Market", price: false },
  ])("触发单 $orderType：Size 可改，Price 铅笔按变体给", ({ orderType, price }) => {
    openOrdersMock.mockReturnValue({
      data: [order({ orderType, triggerCondition: "Price below 1650", triggerPrice: "1650" })],
    });
    render(<OpenOrdersView />);
    expect(screen.getByTestId("order-sz-edit")).toBeTruthy();
    expect(screen.queryByTestId("order-px-edit") !== null).toBe(price);
  });

  it("trailing stop 未激活：Trigger Conditions 列本地化为「激活: X / 回撤: Y%」，不透传 HL 原始英文串", () => {
    openOrdersMock.mockReturnValue({
      data: [
        order({
          orderType: "Trailing Stop Market",
          triggerCondition: "Activation above 2800, retracement 10%, best waiting",
          triggerPrice: "0",
          tif: null,
        }),
      ],
    });
    render(<OpenOrdersView />);
    const cell = screen.getByTestId("order-trigger");
    expect(cell.textContent).not.toContain("Activation");
    expect(cell.textContent).not.toContain("best waiting");
    expect(cell.textContent).toContain("2,800.0");
    expect(cell.textContent).toContain("10%");
  });

  it("trailing stop 已激活：Trigger Conditions 列显示 triggerPx（实时触发价），不是文案里的 best 追踪价", () => {
    openOrdersMock.mockReturnValue({
      data: [
        order({
          orderType: "Trailing Stop Market",
          triggerCondition: "Activation immediate, retracement 10%, best 2453.7",
          triggerPrice: "2699.07",
          tif: null,
        }),
      ],
    });
    render(<OpenOrdersView />);
    const cell = screen.getByTestId("order-trigger");
    expect(cell.textContent).not.toContain("Activation");
    expect(cell.textContent).not.toContain("2453.7");
    expect(cell.textContent).toContain("2,699.1");
    expect(cell.textContent).toContain("10%");
  });

  it("trailing stop 已激活：Trigger Conditions 列带虚线下划线，hover 出 best 追踪价 tooltip（官方原文）", async () => {
    openOrdersMock.mockReturnValue({
      data: [
        order({
          orderType: "Trailing Stop Market",
          triggerCondition: "Activation immediate, retracement 10%, best 2453.7",
          triggerPrice: "2699.07",
          tif: null,
        }),
      ],
    });
    render(<OpenOrdersView />);

    const trigger = screen.getByTestId("order-trigger-active");
    fireEvent.pointerMove(trigger);
    fireEvent.pointerEnter(trigger);
    expect((await screen.findAllByText(/Best recorded price: \$2,453\.7/)).length).toBeGreaterThan(
      0,
    );
  });

  it("trailing stop 未激活：没有 best 追踪价，Trigger Conditions 列不给 tooltip 入口（对齐官方无下划线）", () => {
    openOrdersMock.mockReturnValue({
      data: [
        order({
          orderType: "Trailing Stop Market",
          triggerCondition: "Activation above 2800, retracement 10%, best waiting",
          triggerPrice: "0",
          tif: null,
        }),
      ],
    });
    render(<OpenOrdersView />);
    expect(screen.queryByTestId("order-trigger-active")).toBeNull();
  });

  it("trailing stop：Type 列显示官方短名「Trailing Stop」，不是协议字面量「Trailing Stop Market」", () => {
    openOrdersMock.mockReturnValue({
      data: [
        order({
          orderType: "Trailing Stop Market",
          triggerCondition: "Activation immediate, retracement 10%, best 2453.7",
          triggerPrice: "2699.07",
          tif: null,
        }),
      ],
    });
    render(<OpenOrdersView />);
    expect(screen.getByTestId("order-type").textContent).toBe("Trailing Stop");
  });

  it("触发单：Trigger Conditions 列没有编辑入口", () => {
    openOrdersMock.mockReturnValue({
      data: [
        order({
          orderType: "Stop Limit",
          triggerCondition: "Price below 1650",
          triggerPrice: "1650",
        }),
      ],
    });
    render(<OpenOrdersView />);
    expect(within(screen.getByTestId("order-trigger")).queryByRole("button")).toBeNull();
  });

  it("整仓 TP/SL（size=0）：Size 格不可编辑且不渲染占位图标", () => {
    openOrdersMock.mockReturnValue({
      data: [
        order({
          orderType: "Take Profit Market",
          triggerCondition: "Price above 2100",
          triggerPrice: "2100",
          size: "0",
          isPositionTpsl: true,
        }),
      ],
    });
    render(<OpenOrdersView />);
    const sizeCell = screen.getByTestId("order-sz");
    expect(screen.queryByTestId("order-sz-edit")).toBeNull();
    // 官方在不可编辑的格子零 svg —— 我方也不许留点不动的假铅笔。
    expect(sizeCell.querySelector("svg")).toBeNull();
  });

  it("整仓 TP/SL：Size 显示 Close Position，Original Size 与 Order Value 显占位", () => {
    openOrdersMock.mockReturnValue({
      data: [
        order({
          orderType: "Take Profit Market",
          triggerCondition: "Price above 2500",
          triggerPrice: "2500",
          limitPrice: "2300",
          size: "0",
          originalSize: "0",
          reduceOnly: true,
          isPositionTpsl: true,
        }),
      ],
    });

    render(<OpenOrdersView />);

    expect(screen.getByTestId("order-sz").textContent).toBe("Close Position");
    expect(screen.getByTestId("order-orig-sz").textContent).toBe("--");
    expect(screen.getByTestId("order-value").textContent).toBe("--");
    expect(screen.getByTestId("order-value").textContent).not.toContain("USDC");
    expect(screen.getByTestId("order-px").textContent).toBe("Market");
  });

  it("Price 列按订单价自身量级定长，不随 mid（mock 1904.7）截位或补位（SIGLA-1239）", async () => {
    openOrdersMock.mockReturnValue({
      data: [order({ oid: 7, limitPrice: "84.12", size: "0.2", originalSize: "0.2" })],
    });
    render(<OpenOrdersView />);

    expect(screen.getByTestId("order-px").textContent).toBe("84.12"); // 旧口径按 mid 1904.7 截成 84.1
    fireEvent.click(screen.getByTestId("order-px-edit"));
    expect(((await screen.findByTestId("order-px-input")) as HTMLInputElement).value).toBe("84.12");
  });

  it("点 Size 铅笔 → 初值按 szDecimals 补尾零（SIGLA-1239）", async () => {
    openOrdersMock.mockReturnValue({
      data: [order({ oid: 7, limitPrice: "2000", size: "0.2", originalSize: "0.2" })],
    });
    render(<OpenOrdersView />);

    fireEvent.click(screen.getByTestId("order-sz-edit"));
    expect(((await screen.findByTestId("order-sz-input")) as HTMLInputElement).value).toBe(
      "0.2000",
    );
  });

  it("点 Price 铅笔 → 原地变输入框；改值回车 → submit(field=price, rawInput)", async () => {
    openOrdersMock.mockReturnValue({ data: [order({ oid: 7, limitPrice: "2000" })] });
    render(<OpenOrdersView />);

    expect(screen.getByTestId("order-px").textContent).toContain("2,000.0");
    fireEvent.click(screen.getByTestId("order-px-edit"));
    const input = (await screen.findByTestId("order-px-input")) as HTMLInputElement;
    // 初值按 market 展示精度补零，但不加千分位。
    expect(input.value).toBe("2000.0");

    fireEvent.change(input, { target: { value: "2100" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(modifyMock.submit).toHaveBeenCalledWith(
      expect.objectContaining({ field: "price", rawInput: "2100", order: expect.anything() }),
      expect.any(Function),
    );
  });

  it.each(["price", "size"] as const)(
    "NeedsEnableTrading 时首次点击 %s 编辑只打开统一说明窗，不进入编辑态",
    (field) => {
      canSubmit = false;
      openOrdersMock.mockReturnValue({ data: [order()] });
      render(<OpenOrdersView />);

      const cell = screen.getByTestId(`order-${field === "price" ? "px" : "sz"}`);
      fireEvent.click(within(cell).getByRole("button", { name: "Modify order" }));

      expect(guardMock).toHaveBeenCalledOnce();
      expect(screen.queryByTestId(`order-${field === "price" ? "px" : "sz"}-input`)).toBeNull();
      expect(modifyMock.submit).not.toHaveBeenCalled();
    },
  );

  it("编辑后交易状态失效时确认作废、退出编辑态且不提交", async () => {
    openOrdersMock.mockReturnValue({ data: [order({ oid: 7, limitPrice: "2000" })] });
    render(<OpenOrdersView />);
    fireEvent.click(screen.getByTestId("order-px-edit"));
    const input = await screen.findByTestId("order-px-input");

    canSubmit = false;
    fireEvent.change(input, { target: { value: "2100" } });
    fireEvent.keyDown(input, { key: "Enter" });

    // 提交时的门重验现在在写动作的 run() 里，落在一个微任务后；断的还是同一件事。
    await waitFor(() => {
      expect(screen.queryByTestId("order-px-input")).toBeNull();
    });
    expect(guardMock).toHaveBeenCalledTimes(2);
    expect(modifyMock.submit).not.toHaveBeenCalled();
  });

  it("编辑态按 Confirm → submit；mousedown 不被 blur 抢断", async () => {
    openOrdersMock.mockReturnValue({ data: [order({ oid: 9, size: "0.1" })] });
    render(<OpenOrdersView />);

    fireEvent.click(screen.getByTestId("order-sz-edit"));
    const input = (await screen.findByTestId("order-sz-input")) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "0.25" } });
    const confirm = screen.getByTestId("order-sz-confirm");
    fireEvent.mouseDown(confirm);
    fireEvent.click(confirm);

    expect(modifyMock.submit).toHaveBeenCalledWith(
      expect.objectContaining({ field: "size", rawInput: "0.25" }),
      expect.any(Function),
    );
  });

  it.each([
    { field: "px", orderType: "Limit" },
    { field: "sz", orderType: "Stop Limit" },
  ])("$orderType 的 $field 编辑态显示可见 Confirm", async ({ field, orderType }) => {
    openOrdersMock.mockReturnValue({ data: [order({ orderType })] });
    render(<OpenOrdersView />);

    fireEvent.click(screen.getByTestId(`order-${field}-edit`));

    const confirm = await screen.findByRole("button", { name: "Confirm" });
    expect(confirm.textContent).toBe("Confirm");
  });

  it("Esc → 退出编辑态，不提交", async () => {
    openOrdersMock.mockReturnValue({ data: [order()] });
    render(<OpenOrdersView />);

    fireEvent.click(screen.getByTestId("order-px-edit"));
    const input = await screen.findByTestId("order-px-input");
    fireEvent.keyDown(input, { key: "Escape" });

    expect(screen.queryByTestId("order-px-input")).toBeNull();
    expect(modifyMock.submit).not.toHaveBeenCalled();
  });
});

// spot / outcome 市场只断「用了哪个精度方法、喂了什么」：印出入参，免得断言耦合各市场的精度表。
const spotMarket = {
  wsCoin: "@1035",
  assetIndex: 1035,
  displayName: "HYPE/USDC",
  quote: "USDC",
  quoteDisplayName: "USDC",
  formatSizeFormatted: (value: unknown) => `ssz:${String(value)}`,
  // 改单编辑初值：数量按 lot 取整的裸串、价格走镜像门的裸串；键入接纳门此处恒放行。
  roundSizeToLot: (value: unknown) => ({ toFixed: () => `lot:${String(value)}` }),
  formatOfficialPrice: (value: unknown) => `raw:${String(value)}`,
  acceptsSizeInput: () => true,
  acceptsPriceInput: () => true,
  // 第二参是补尾零的量级参考价：取价格自身（官方 `2,800.0` 口径），一并印出来以便断言。
  formatOfficialPriceFormattedForDisplay: (price: unknown, reference: unknown) =>
    `spot:${String(price)}@${String(reference)}`,
} as unknown as SpotMarket;
const outcomeMarket = {
  outcomeId: 7,
  quoteToken: "USDH",
  // 撤单走真 `useCancelOutcomeOrderActions` → 仓储按 HL asset-id（1e8 + outcomeId*10 + sideIndex）撤。
  assetIdFor: (side: "yes" | "no") => 100_000_070 + (side === "yes" ? 0 : 1),
  formatSize: (value: unknown) => `sz:${String(value)}`,
  formatOfficialPriceFormatted: (value: unknown) => `px:${String(value)}`,
} as unknown as OutcomeMarket;

function spotRow(overrides: Partial<SpotOpenOrderFields> = {}): AccountOpenOrderRow {
  const spotOrder = new SpotOpenOrder({
    oid: 42,
    coin: "@1035",
    side: "buy",
    limitPx: "0.1",
    sz: "10",
    origSz: "10",
    timestamp: new Date(2026, 5, 10, 18, 30, 30).getTime(),
    orderType: "Limit",
    tif: "Gtc",
    ...overrides,
  });
  return {
    type: "spot",
    side: spotOrder.side,
    marketKey: "spot:@1035",
    marketLabel: spotMarket.displayName,
    order: spotOrder,
    market: spotMarket,
  };
}

function outcomeRow(): AccountOpenOrderRow {
  const outcomeOrder = new OutcomeOpenOrder({
    oid: 77,
    coin: "#70",
    side: "sell",
    limitPrice: "0.42",
    size: "5",
    originalSize: "8",
    timestamp: 1,
    orderType: "Limit",
  });
  return {
    type: "outcomes",
    side: outcomeOrder.side,
    marketKey: "outcome:7",
    marketLabel: "Election · Yes",
    order: outcomeOrder,
    market: outcomeMarket,
    outcomeSide: "yes",
    outcomeUnit: "Yes",
  };
}

/** 按 oid 取行内某格（三类行同表，testid 按列共用）。 */
function cellOf(oid: number, testId: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(`tr[data-order-oid="${String(oid)}"]`);
  if (!row) throw new Error(`row ${String(oid)} not rendered`);
  return within(row).getByTestId(testId);
}

describe("OpenOrdersView 合表：spot / outcome 行", () => {
  beforeEach(() => {
    canAttempt = true;
    canSubmit = true;
    guardMock.mockReset().mockImplementation(() => canSubmit);
    exchangeCancel.mockReset().mockResolvedValue(undefined);
    submitToastSuccessMock.mockReset();
    submitToastErrorMock.mockReset();
    selectSpotMarket(DEFAULT_SPOT_COIN);
    modifyMock.submit.mockClear();
    modifySpotMock.pendingOid = undefined;
    modifySpotMock.awaitingOid = undefined;
    modifySpotMock.submit.mockClear();
  });
  afterEach(cleanup);

  it("三类行同一张表：表头一份、行序照上游、Cancel All 只在末列表头出现一次、逐行各有 Cancel", () => {
    render(
      <OpenOrdersViewSubject
        read={{ kind: "ready", rows: [] }}
        {...NO_SORTING}
        rows={[spotRow(), perpRow(order({ oid: 1 })), outcomeRow()]}
        cancelAllHeader={<span data-testid="cancel-all-header">Cancel All</span>}
      />,
    );

    expect(screen.getAllByRole("table")).toHaveLength(1);
    expect(screen.getAllByRole("columnheader")).toHaveLength(12);
    expect(screen.queryByRole("columnheader", { name: "Filled" })).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "Side" })).toBeNull();
    expect(screen.getAllByTestId("cancel-all-header")).toHaveLength(1);
    expect(
      Array.from(document.querySelectorAll("tbody tr[data-order-oid]")).map((row) =>
        row.getAttribute("data-order-oid"),
      ),
    ).toEqual(["42", "1", "77"]);
    expect(screen.getAllByTestId("order-cancel-btn")).toHaveLength(3);
  });

  it("spot 行：Time 带日期，Direction 印买卖并着色，数量走市场格式化，Reduce Only / Trigger / TP/SL 印 --，Size / Price 各一支改单铅笔", () => {
    render(
      <OpenOrdersViewSubject
        read={{ kind: "ready", rows: [] }}
        {...NO_SORTING}
        rows={[spotRow({ sz: "4", origSz: "10" })]}
      />,
    );

    expect(cellOf(42, "order-time").textContent).toBe("06/10/2026, 18:30:30");
    expect(cellOf(42, "order-type").textContent).toBe("Limit");
    expect(cellOf(42, "order-side").textContent).toBe("Buy");
    expect(cellOf(42, "order-sz").textContent).toBe("ssz:4");
    expect(cellOf(42, "order-orig-sz").textContent).toBe("ssz:10");
    expect(cellOf(42, "order-reduce").textContent).toBe("--");
    expect(cellOf(42, "order-trigger").textContent).toBe("N/A");
    expect(cellOf(42, "order-tpsl").textContent).toBe("--");
    expect(screen.getAllByRole("button", { name: "Modify order" })).toHaveLength(2);
  });

  it("spot 行点 Price 铅笔 → 原地变输入框（初值=裸串）；改值回车 → modifySpot.submit(field=price, rawInput)（SIGLA-1238）", async () => {
    render(
      <OpenOrdersViewSubject
        read={{ kind: "ready", rows: [] }}
        {...NO_SORTING}
        rows={[spotRow()]}
      />,
    );

    fireEvent.click(within(cellOf(42, "order-px")).getByRole("button", { name: "Modify order" }));
    const input = (await screen.findByTestId("order-px-input")) as HTMLInputElement;
    expect(input.value).toBe("raw:0.1");
    fireEvent.change(input, { target: { value: "0.09" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(modifySpotMock.submit).toHaveBeenCalledWith(
      expect.objectContaining({ field: "price", rawInput: "0.09", order: expect.anything() }),
      expect.any(Function),
    );
    expect(modifyMock.submit).not.toHaveBeenCalled();
  });

  it("spot 行点 Size 铅笔 → Confirm 可见；确认 → modifySpot.submit(field=size)", async () => {
    render(
      <OpenOrdersViewSubject
        read={{ kind: "ready", rows: [] }}
        {...NO_SORTING}
        rows={[spotRow()]}
      />,
    );

    fireEvent.click(within(cellOf(42, "order-sz")).getByRole("button", { name: "Modify order" }));
    expect(((await screen.findByTestId("order-sz-input")) as HTMLInputElement).value).toBe(
      "lot:10",
    );
    fireEvent.change(screen.getByTestId("order-sz-input"), { target: { value: "5" } });
    const confirm = screen.getByRole("button", { name: "Confirm" });
    fireEvent.mouseDown(confirm);
    fireEvent.click(confirm);

    expect(modifySpotMock.submit).toHaveBeenCalledWith(
      expect.objectContaining({ field: "size", rawInput: "5" }),
      expect.any(Function),
    );
  });

  it.each([
    { name: "非 limit 订单类型", overrides: { orderType: "Stop Limit" } },
    {
      name: "tif 缺省（线上帧没带）",
      // 显式 undefined 盖掉 spotRow 默认 Gtc；SpotOpenOrder 构造器把 undefined 当缺省。
      overrides: { tif: undefined } as unknown as Partial<SpotOpenOrderFields>,
    },
    { name: "tif 不可回传", overrides: { tif: "LiquidationMarket" as const } },
  ])("spot 行 $name 不渲染铅笔（不留点不动的假入口）", ({ overrides }) => {
    render(
      <OpenOrdersViewSubject
        read={{ kind: "ready", rows: [] }}
        {...NO_SORTING}
        rows={[spotRow(overrides)]}
      />,
    );

    expect(screen.queryByRole("button", { name: "Modify order" })).toBeNull();
  });

  it("spot Chase 腿不渲染铅笔（官方不提供 Modify）", () => {
    const startedAt = Date.UTC(2026, 0, 2);
    const cloid = encodeChaseCloid({
      startedAt,
      nonce: 1,
      totalSize: "4",
      szDecimals: 4,
      reduceOnly: false,
      legIndex: 0,
    });
    render(
      <OpenOrdersViewSubject
        read={{ kind: "ready", rows: [] }}
        {...NO_SORTING}
        rows={[spotRow({ cloid, timestamp: startedAt + 1_000 })]}
      />,
    );

    expect(screen.queryByRole("button", { name: "Modify order" })).toBeNull();
  });

  it.each(["pending", "awaiting"] as const)(
    "spot 行改单 %s 时铅笔与 Cancel 一并禁用（未确认的改单不得重发 / 并发撤单）",
    (state) => {
      if (state === "pending") modifySpotMock.pendingOid = 42;
      else modifySpotMock.awaitingOid = 42;
      render(
        <OpenOrdersViewSubject
          read={{ kind: "ready", rows: [] }}
          {...NO_SORTING}
          rows={[spotRow()]}
        />,
      );

      for (const pencil of screen.getAllByRole("button", { name: "Modify order" })) {
        expect((pencil as HTMLButtonElement).disabled).toBe(true);
      }
      expect((screen.getByTestId("order-cancel-btn") as HTMLButtonElement).disabled).toBe(true);
    },
  );

  it("outcome 行没有改单铅笔（官方是否支持待核实，本批不做）", () => {
    render(
      <OpenOrdersViewSubject
        read={{ kind: "ready", rows: [] }}
        {...NO_SORTING}
        rows={[outcomeRow()]}
      />,
    );

    expect(screen.queryByRole("button", { name: "Modify order" })).toBeNull();
  });

  it("spot Chase 腿（按 cloid 解码判）Type 印 Chase（SIGLA-1316）", () => {
    const startedAt = Date.UTC(2026, 0, 2);
    const cloid = encodeChaseCloid({
      startedAt,
      nonce: 1,
      totalSize: "4",
      szDecimals: 4,
      reduceOnly: false,
      legIndex: 0,
    });
    render(
      <OpenOrdersViewSubject
        read={{ kind: "ready", rows: [] }}
        {...NO_SORTING}
        rows={[spotRow({ sz: "4", origSz: "10", cloid, timestamp: startedAt + 1_000 })]}
      />,
    );

    expect(cellOf(42, "order-type").textContent).toBe("Chase");
  });

  it("spot Order Value 是只读对账列：走镜像门 HALF_UP 且带千分位与报价币（0.1235 × 10005 = 1235.6175 → 1,235.62）", () => {
    render(
      <OpenOrdersViewSubject
        read={{ kind: "ready", rows: [] }}
        {...NO_SORTING}
        rows={[spotRow({ oid: 43, limitPx: "0.1235", sz: "10005" })]}
      />,
    );

    // 值后缀该市场的报价币（与 perps 行的 USDC 后缀同形）。
    expect(cellOf(43, "order-value").textContent).toBe("1,235.62USDC");
  });

  it("spot Market 印 canonical 名称（不印 @{index}）、可切到该 spot market，价格走补尾零的精度门", () => {
    render(
      <OpenOrdersViewSubject
        read={{ kind: "ready", rows: [] }}
        {...NO_SORTING}
        rows={[spotRow()]}
      />,
    );

    expect(screen.queryByText("@1035")).toBeNull();
    expect(cellOf(42, "order-px").textContent).toBe("spot:0.1@0.1");
    const marketButton = screen.getByRole("button", { name: "Switch to HYPE/USDC" });
    expect(marketButton.textContent).toBe("HYPE/USDC");
    fireEvent.click(marketButton);
    // 按市场身份 wsCoin 导航（displayName 撞车不唯一），reconciler 再规范成显示名 URL。
    expect(activeSpotMarketStore.getState().coin).toBe("@1035");
  });

  it("Ready 时 spot Cancel 到达 mutation 并落成功反馈", async () => {
    render(
      <OpenOrdersViewSubject
        read={{ kind: "ready", rows: [] }}
        {...NO_SORTING}
        rows={[spotRow()]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(submitToastLoadingMock).toHaveBeenCalledWith("Canceling");
    // spot asset = 10000 + assetIndex，按 oid 撤。
    await waitFor(() =>
      expect(exchangeCancel).toHaveBeenCalledWith({
        cancels: [{ a: 11_035, o: 42 }],
      }),
    );
    await waitFor(() => {
      expect(submitToastSuccessMock).toHaveBeenCalledWith("Canceled order", { id: "cancel-toast" });
    });
  });

  it("NeedsEnableTrading 时 spot Cancel 保持可发现，只打开说明窗且 mutation 不穿透", () => {
    canSubmit = false;
    render(
      <OpenOrdersViewSubject
        read={{ kind: "ready", rows: [] }}
        {...NO_SORTING}
        rows={[spotRow()]}
      />,
    );

    const button = screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    fireEvent.click(button);

    expect(guardMock).toHaveBeenCalledOnce();
    expect(exchangeCancel).not.toHaveBeenCalled();
  });

  it("不可尝试的 gate 状态下 spot / outcome Cancel 都保持业务禁用", () => {
    canAttempt = false;
    render(
      <OpenOrdersViewSubject
        read={{ kind: "ready", rows: [] }}
        {...NO_SORTING}
        rows={[spotRow(), outcomeRow()]}
      />,
    );

    const buttons = screen.getAllByRole("button", { name: "Cancel" });
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it("outcome 行：Market 印标签且无切市场入口，数量 / 价格走 outcome 市场精度，Order Value 带 quoteToken，不适用格印 --", async () => {
    render(
      <OpenOrdersViewSubject
        read={{ kind: "ready", rows: [] }}
        {...NO_SORTING}
        rows={[outcomeRow()]}
      />,
    );

    const market = cellOf(77, "order-coin");
    expect(market.textContent).toBe("Election · Yes");
    expect(within(market).queryByRole("button")).toBeNull();
    expect(cellOf(77, "order-side").textContent).toBe("Sell");
    expect(cellOf(77, "order-sz").textContent).toBe("sz:5");
    expect(cellOf(77, "order-orig-sz").textContent).toBe("sz:8");
    expect(cellOf(77, "order-px").textContent).toBe("px:0.42");
    expect(cellOf(77, "order-value").textContent).toBe("2.10USDH");
    expect(cellOf(77, "order-reduce").textContent).toBe("--");
    expect(cellOf(77, "order-trigger").textContent).toBe("N/A");
    expect(cellOf(77, "order-tpsl").textContent).toBe("--");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(exchangeCancel).toHaveBeenCalledWith({
        cancels: [{ a: 100_000_070, o: 77 }],
      }),
    );
    expect(submitToastLoadingMock).toHaveBeenCalledWith("Canceling");
    await waitFor(() => {
      expect(submitToastSuccessMock).toHaveBeenCalledWith("Canceled order", { id: "cancel-toast" });
    });
  });
});

describe("ReadOnlyOpenOrdersView（第三方地址视角）", () => {
  afterEach(cleanup);

  it("三类行同表、11 列无 Cancel 列，除排序外无任何按钮（无切市场 / 改单 / 撤单）", () => {
    render(
      <ReadOnlyOpenOrdersView
        read={{ kind: "ready", rows: [] }}
        {...NO_SORTING}
        rows={[perpRow(order({ oid: 1 })), spotRow(), outcomeRow()]}
      />,
    );

    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "Time",
      "Type",
      "Market",
      "Direction",
      "Size",
      "Original Size",
      "Order Value",
      "Price",
      "Reduce Only",
      "Trigger Conditions",
      "TP/SL",
    ]);
    expect(screen.queryAllByTestId("order-cancel-btn")).toHaveLength(0);
    expect(
      screen.queryAllByRole("button").filter((b) => !b.dataset["testid"]?.startsWith("sort-")),
    ).toEqual([]);
    // 只读视角名称照常显示，只是不可点。
    expect(cellOf(1, "order-coin").textContent).toBe("ETH");
    expect(cellOf(42, "order-coin").textContent).toBe("HYPE/USDC");
  });
});
