// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentProvider } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot, type OrderFields, type PositionTpslMode } from "@sigla/perps";
import { createTestPerpsRuntime, Order, PerpMarket, Position } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";
import { TooltipProvider } from "@sigla/uikit/ui/tooltip";

import { cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { PositionTpslDialog } from "./PositionTpslDialog";

// 提交按钮读 perps 成品写动作（ADR-0108）：真 `usePositionTpslAction` 跑在 fake perps runtime + 测试 signer 上，
// 会话恒给真实 Ready（`TestAccountProvider`）。本文件测的是**弹窗字段内容**，不点提交；
// 门控本身的覆盖在 `contexts/perps/.../usePositionTpslAction.test.tsx`。
const MASTER = asAddress("0x1111111111111111111111111111111111111111");
const AGENT = asAddress("0x2222222222222222222222222222222222222222");

function TradingReady({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <RuntimeRegistryProvider
        create={() => [bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime())]}
      >
        <TestAccountProvider
          account={MASTER}
          agent={AGENT}
          signer={createTestTradingSigner({ accountAddress: MASTER, agentAddress: AGENT })}
        >
          <TradingWriteIntentProvider renderExplainer={() => null}>
            {children}
          </TradingWriteIntentProvider>
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

globalThis.ResizeObserver = class {
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
};
Element.prototype.scrollIntoView = vi.fn();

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

const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

const position = new Position({
  coin: "BTC",
  signedSize: "0.5",
  entryPrice: "100000",
  leverage: 20,
  marginMode: "isolated",
});

function order(overrides: Partial<OrderFields> = {}): Order {
  return new Order({
    oid: 1,
    coin: "BTC",
    side: "sell",
    limitPrice: "54000",
    size: "0",
    originalSize: "0",
    timestamp: 1,
    reduceOnly: true,
    orderType: "Stop Market",
    triggerCondition: "Price below 55000",
    triggerPrice: "55000",
    tif: null,
    isPositionTpsl: true,
    ...overrides,
  });
}

function setup({
  defaultMode,
  existingOrders = [],
  existingOrdersReady = true,
}: {
  readonly defaultMode?: PositionTpslMode;
  readonly existingOrders?: ReadonlyArray<Order>;
  readonly existingOrdersReady?: boolean;
} = {}): void {
  render(
    <TradingReady>
      <TooltipProvider>
        <PositionTpslDialog
          position={position}
          market={market}
          markPrice="102000"
          existingOrders={existingOrders}
          existingOrdersReady={existingOrdersReady}
          defaultMode={defaultMode}
          onOpenChange={vi.fn()}
        />
      </TooltipProvider>
    </TradingReady>,
  );
}

afterEach(cleanup);

describe("PositionTpslDialog fields", () => {
  it("只展示 Entire Position 与 Fixed Size 两个数量模式", () => {
    setup();

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Entire Position",
      "Fixed Size",
    ]);
    expect(screen.queryByText("Trailing")).toBeNull();
    expect(screen.queryByText("Not supported yet")).toBeNull();
  });

  it("Take Profit 与 Stop Loss 可独立切换为 Limit 并显示各自 Limit Price", async () => {
    setup();

    const takeProfitOrderType = screen.getByRole("button", { name: "Take Profit order type" });
    fireEvent.pointerDown(takeProfitOrderType, { button: 0 });
    fireEvent.click(takeProfitOrderType);
    fireEvent.click(await screen.findByRole("menuitem", { name: /Limit Take Profit/ }));

    expect(screen.getByTestId("position-tpsl-tp-limit")).toBeTruthy();
    expect(screen.queryByTestId("position-tpsl-sl-limit")).toBeNull();

    const stopLossOrderType = screen.getByRole("button", { name: "Stop Loss order type" });
    fireEvent.pointerDown(stopLossOrderType, { button: 0 });
    fireEvent.click(stopLossOrderType);
    fireEvent.click(await screen.findByRole("menuitem", { name: /Limit Stop Loss/ }));

    expect(screen.getByTestId("position-tpsl-tp-limit")).toBeTruthy();
    expect(screen.getByTestId("position-tpsl-sl-limit")).toBeTruthy();
  });

  it("loading 与 ready 状态都使用 Position TP/SL 标题", () => {
    setup({ existingOrdersReady: false });

    expect(screen.getByRole("heading", { name: "TP/SL for Position" })).toBeTruthy();
    expect(screen.queryByText("Take Profit / Stop Loss")).toBeNull();

    cleanup();
    setup();

    expect(screen.getByRole("heading", { name: "TP/SL for Position" })).toBeTruthy();
    expect(screen.queryByText("Take Profit / Stop Loss")).toBeNull();
  });

  it("以 canonical market、Position 与价格组成四项摘要，并保留方向和杠杆", () => {
    setup();

    for (const label of ["Market", "Position", "Entry Price", "Mark Price"]) {
      expect(screen.getAllByText(label)).toHaveLength(1);
    }
    expect(screen.getByText(market.displayName)).toBeTruthy();
    expect(screen.getByText("0.500 BTC")).toBeTruthy();
    expect(screen.getByText("LONG")).toBeTruthy();
    expect(screen.getByText("20x")).toBeTruthy();
  });

  it("持仓 Entry 与 Mark 价格按同一 ROUND_HALF_UP 展示契约渲染", () => {
    const ethMarket = new PerpMarket({
      coin: "ETH",
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 50,
      onlyIsolated: false,
      isDelisted: false,
    });
    const ethPosition = new Position({
      coin: "ETH",
      signedSize: "0.5",
      entryPrice: "1904.96",
      leverage: 20,
      marginMode: "isolated",
    });

    render(
      <TradingReady>
        <TooltipProvider>
          <PositionTpslDialog
            position={ethPosition}
            market={ethMarket}
            markPrice="1868.7789075489"
            existingOrders={[]}
            existingOrdersReady
            defaultMode={undefined}
            onOpenChange={vi.fn()}
          />
        </TooltipProvider>
      </TradingReady>,
    );

    expect(screen.getByText("1,905.0 USDC")).toBeTruthy();
    expect(screen.getAllByText("1,868.8 USDC")).toHaveLength(2);
  });

  it("Entry Price 以自身量级定小数位，不被 Mark 的位数舍掉有效位（SIGLA-1306）", () => {
    const btcMarket = new PerpMarket({
      coin: "BTC",
      assetIndex: 0,
      szDecimals: 3,
      maxLeverage: 50,
      onlyIsolated: false,
      isDelisted: false,
    });
    const btcPosition = new Position({
      coin: "BTC",
      signedSize: "0.5",
      entryPrice: "4204.4",
      leverage: 20,
      marginMode: "isolated",
    });

    render(
      <TradingReady>
        <TooltipProvider>
          <PositionTpslDialog
            position={btcPosition}
            market={btcMarket}
            markPrice="82100"
            existingOrders={[]}
            existingOrdersReady
            defaultMode={undefined}
            onOpenChange={vi.fn()}
          />
        </TooltipProvider>
      </TradingReady>,
    );

    // Entry（4,204.4）与 Mark（82,100）量级不同——旧实现共用 markPrice 绑定的参考价会把
    // Entry 舍到 mark 的 0 位小数（印成 "4,204"），这里断言不丢有效位。Mark 在头部与正文各出现
    // 一次（同既有「1,868.8 USDC」用例的形状）。
    expect(screen.getByText("4,204.4 USDC")).toBeTruthy();
    expect(screen.getAllByText("82,100 USDC")).toHaveLength(2);
  });

  it("TP/SL amount 输入分别以 Gain/Loss 作可见且可访问的 label", () => {
    setup();

    expect(screen.getByRole("textbox", { name: "Gain" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Loss" })).toBeTruthy();
    expect(screen.getByText("Gain")).toBeTruthy();
    expect(screen.getByText("Loss")).toBeTruthy();
    expect((screen.getByTestId("position-tpsl-tp-roe") as HTMLInputElement).placeholder).not.toBe(
      "ROE",
    );
    expect((screen.getByTestId("position-tpsl-sl-roe") as HTMLInputElement).placeholder).not.toBe(
      "ROE",
    );
    expect(screen.getByTestId("position-tpsl-tp-roe-slider")).toBeTruthy();
    expect(screen.getByTestId("position-tpsl-sl-roe-slider")).toBeTruthy();
  });

  it("两个单位菜单仅呈现 $ 与 %", () => {
    setup();

    for (const kind of ["tp", "sl"] as const) {
      const unitTrigger = screen.getByTestId(`position-tpsl-${kind}-unit`);
      fireEvent.pointerDown(unitTrigger, { button: 0 });
      fireEvent.click(unitTrigger);

      expect(screen.getByRole("menuitem", { name: "$" })).toBeTruthy();
      expect(screen.getByRole("menuitem", { name: "%" })).toBeTruthy();
      expect(screen.queryByRole("menuitem", { name: /Profit|Loss|ROE/ })).toBeNull();

      fireEvent.keyDown(document, { key: "Escape" });
    }
  });

  it("空 TP/SL 腿不渲染 is off 文案", () => {
    setup();

    expect(screen.queryByText("Take Profit is off.")).toBeNull();
    expect(screen.queryByText("Stop Loss is off.")).toBeNull();
  });

  it("Entire Position 说明整仓触发与平仓后自动撤单", () => {
    setup();

    expect(
      screen.getByText(
        /Closes your full position when triggered, and cancels automatically if the position is closed first/i,
      ),
    ).toBeTruthy();
  });

  it("Fixed Size 说明下发后不会随未来仓位变化", () => {
    setup({ defaultMode: "fixed" });

    expect(screen.getByText(/It won't adjust if your position changes later/i)).toBeTruthy();
    expect(screen.queryByText(/Closes your full position/i)).toBeNull();
  });

  it("ROE 滑块刻度样式与下单区百分比滑块一致", () => {
    setup();

    const slider = screen.getByTestId("position-tpsl-tp-roe-slider");
    const track = slider.querySelector('[data-slot="slider-track"]');
    const zeroMark = slider.querySelector('[data-position-tpsl-slider-mark="0"]');
    const maxMark = slider.querySelector('[data-position-tpsl-slider-mark="200"]');

    expect(track).toBeTruthy();
    expect(zeroMark).toBeTruthy();
    expect(maxMark).toBeTruthy();
    expect((track as HTMLElement).classList.contains("mx-2")).toBe(true);
    expect((zeroMark as HTMLElement).style.left).toBe("");
    expect((maxMark as HTMLElement).style.left).toBe("");
    expect((zeroMark as HTMLElement).classList.contains("h-1.5")).toBe(true);
    expect((zeroMark as HTMLElement).classList.contains("w-1.5")).toBe(true);
    expect((zeroMark as HTMLElement).classList.contains("absolute")).toBe(false);
    expect((zeroMark as HTMLElement).classList.contains("rounded-full")).toBe(true);
    expect((zeroMark as HTMLElement).classList.contains("bg-foreground")).toBe(true);
    expect((maxMark as HTMLElement).classList.contains("h-1.5")).toBe(true);
    expect((maxMark as HTMLElement).classList.contains("w-1.5")).toBe(true);
    expect((maxMark as HTMLElement).classList.contains("absolute")).toBe(false);
    expect((maxMark as HTMLElement).classList.contains("rounded-full")).toBe(true);
    expect((maxMark as HTMLElement).classList.contains("bg-fill")).toBe(true);
  });

  it("ROE 输入回写 trigger price", () => {
    setup();

    fireEvent.change(screen.getByTestId("position-tpsl-tp-roe"), {
      target: { value: "100" },
    });

    expect((screen.getByTestId("position-tpsl-tp-trigger") as HTMLInputElement).value).toBe(
      "105000",
    );
  });

  it("Fixed Size 模式渲染 size slider，并默认整仓 size", () => {
    setup({ defaultMode: "fixed" });

    expect(screen.getByTestId("position-tpsl-fixed-size-slider")).toBeTruthy();
    expect((screen.getByTestId("position-tpsl-fixed-size") as HTMLInputElement).value).toBe("0.5");
  });

  it("已有整仓 TP/SL 时默认回填到表单", () => {
    setup({
      existingOrders: [
        order({
          oid: 11,
          orderType: "Take Profit Market",
          triggerCondition: "Price above 66000",
          triggerPrice: "66000",
          limitPrice: "59400",
        }),
        order({
          oid: 12,
          orderType: "Stop Limit",
          triggerCondition: "Price below 55000",
          triggerPrice: "55000",
          limitPrice: "54500",
        }),
      ],
    });

    expect((screen.getByTestId("position-tpsl-tp-trigger") as HTMLInputElement).value).toBe(
      "66000",
    );
    expect((screen.getByTestId("position-tpsl-sl-trigger") as HTMLInputElement).value).toBe(
      "55000",
    );
    expect((screen.getByTestId("position-tpsl-sl-limit") as HTMLInputElement).value).toBe("54500");
  });

  it("openOrders 未就绪时不把空数组初始化进表单，数据到达后再回填整仓 TP/SL", () => {
    const { rerender } = render(
      <TradingReady>
        <TooltipProvider>
          <PositionTpslDialog
            position={position}
            market={market}
            markPrice="102000"
            existingOrders={[]}
            existingOrdersReady={false}
            defaultMode={undefined}
            onOpenChange={vi.fn()}
          />
        </TooltipProvider>
      </TradingReady>,
    );

    expect(screen.getByText("Loading TP/SL orders…")).toBeTruthy();
    expect(screen.queryByTestId("position-tpsl-tp-trigger")).toBeNull();

    rerender(
      <TradingReady>
        <TooltipProvider>
          <PositionTpslDialog
            position={position}
            market={market}
            markPrice="102000"
            existingOrders={[
              order({
                oid: 11,
                orderType: "Take Profit Market",
                triggerCondition: "Price above 66000",
                triggerPrice: "66000",
              }),
            ]}
            existingOrdersReady
            defaultMode={undefined}
            onOpenChange={vi.fn()}
          />
        </TooltipProvider>
      </TradingReady>,
    );

    expect((screen.getByTestId("position-tpsl-tp-trigger") as HTMLInputElement).value).toBe(
      "66000",
    );
  });

  it("从整仓切到 Fixed Size 时渲染空白新增表单", () => {
    setup({
      existingOrders: [
        order({
          oid: 11,
          orderType: "Take Profit Market",
          triggerCondition: "Price above 66000",
          triggerPrice: "66000",
        }),
        order({
          oid: 12,
          orderType: "Stop Market",
          triggerCondition: "Price below 55000",
          triggerPrice: "55000",
        }),
      ],
    });

    const fixedTab = screen.getByRole("tab", { name: "Fixed Size" });
    fireEvent.pointerDown(fixedTab, { button: 0, ctrlKey: false });
    fireEvent.mouseDown(fixedTab, { button: 0, ctrlKey: false });
    fireEvent.mouseUp(fixedTab, { button: 0, ctrlKey: false });
    fireEvent.click(fixedTab);

    expect((screen.getByTestId("position-tpsl-fixed-size") as HTMLInputElement).value).toBe("0.5");
    expect((screen.getByTestId("position-tpsl-tp-trigger") as HTMLInputElement).value).toBe("");
    expect((screen.getByTestId("position-tpsl-sl-trigger") as HTMLInputElement).value).toBe("");
  });

  it("«$» 模式金额框保留用户原始输入，不被派生值格式化吞掉（可持续编辑）", () => {
    setup();

    // 切 TP 单位下拉到 «$»。
    const unitTrigger = screen.getByTestId("position-tpsl-tp-unit");
    fireEvent.pointerDown(unitTrigger, { button: 0 });
    fireEvent.click(unitTrigger);
    fireEvent.click(screen.getByRole("menuitem", { name: "$" }));

    const amount = screen.getByTestId("position-tpsl-tp-roe") as HTMLInputElement;
    fireEvent.focus(amount);
    fireEvent.change(amount, { target: { value: "7" } });

    // 修前：派生 amountValue 恒 toFixed(2) → 框内变 "7.00"，后续 sub-tick 输入被舍回吞掉；
    // 修后：聚焦缓冲保留原始 "7"，可继续编辑。
    expect(amount.value).toBe("7");

    fireEvent.change(amount, { target: { value: "75" } });
    expect(amount.value).toBe("75");
  });

  it("触发价已被 mark 越过时，提示文案用 warning 色（不是跌色）", () => {
    setup();

    // long 仓 mark=102000：TP 触发价填 101000（低于 mark）→ 已越过，会立即触发。
    fireEvent.change(screen.getByTestId("position-tpsl-tp-trigger"), {
      target: { value: "101000" },
    });

    const validity = screen.getByTestId("position-tpsl-tp-validity");
    expect(validity.classList.contains("text-warning")).toBe(true);
    expect(validity.classList.contains("text-short")).toBe(false);
  });

  it("触发价键入门（SIGLA-1151）：超 5 sig figs 的 110000.2 打不进去，合法整数 / 前缀照常；失焦回填不改合法值", () => {
    setup();

    // 原先可键入 110000.2、失焦经 side-aware CEIL 回填 110010；键入门前置后该形态当场被拒（与 HL 官方逐键过滤一致）。
    const trigger = screen.getByTestId("position-tpsl-tp-trigger") as HTMLInputElement;
    fireEvent.focus(trigger);
    fireEvent.change(trigger, { target: { value: "110000.2" } });
    expect(trigger.value).toBe("");
    fireEvent.change(trigger, { target: { value: "110010" } });
    expect(trigger.value).toBe("110010");
    fireEvent.change(trigger, { target: { value: "abc" } });
    expect(trigger.value).toBe("110010");
    fireEvent.blur(trigger);
    expect(trigger.value).toBe("110010");
  });

  it("不渲染 TP/SL 启用勾选", () => {
    setup();

    expect(screen.queryByTestId("position-tpsl-tp-enabled")).toBeNull();
    expect(screen.queryByTestId("position-tpsl-sl-enabled")).toBeNull();
  });
});
