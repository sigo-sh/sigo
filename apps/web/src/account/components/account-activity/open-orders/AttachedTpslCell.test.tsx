// @vitest-environment jsdom
import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentProvider } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { outcomeRuntimeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime } from "@sigla/outcome/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime, Order } from "@sigla/perps/testing";
import type { AccountOpenOrderRow } from "@sigla/portfolio";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";

import {
  cleanup,
  fireEvent,
  render as renderWithI18n,
  screen,
} from "@/platform/i18n/renderWithI18n.fixture";

import { AttachedTpslCell, AttachedTpslDialog } from "./AttachedTpslCell";
import { OpenOrdersView } from "./OpenOrdersView";

/** 宿主不高亮任何列；本文件不测排序。 */
const NO_SORTING = { ordering: null, onOrderingChange: () => undefined };

// perps / outcome 撤单 hook 走真实现（fake runtime）：签名者要有账户地址才能取下单会话；
// 本文件不点撤单，`exchange` 不会被调到。账户走 `TestAccountProvider`（Ready + 预置 signer）+
// 真 `TradingWriteIntentProvider`：纯折叠核（createTradingWriteAction）与入口动作都是**真的**。
// 合表也为 spot / outcome 行各取一次撤单门；本文件只渲染 perps 行。spot / outcome 都走真 hook（fake runtime）。
vi.mock("./useModifyOrder", () => ({
  useModifyOrder: () => ({
    isPending: false,
    pendingOid: undefined,
    isAwaitingConfirmation: () => false,
    submit: vi.fn(),
  }),
}));

vi.mock("./useModifySpotOrder", () => ({
  useModifySpotOrder: () => ({
    pendingOid: undefined,
    isAwaitingConfirmation: () => false,
    submit: vi.fn(),
  }),
}));

/**
 * 合表的 perps / spot / outcome 撤单 / 切市场 hook 跑真实现：平台 + fake perps / spot / outcome runtime 内联在调用点（不抽包装组件，
 * React Compiler 会 memo 子元素）；rerender 同样包一层，provider 挂载期只建一次。
 */
function render(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const perpsRuntime = createTestPerpsRuntime();
  const spotRuntime = createTestSpotRuntime();
  const outcomeRuntime = createTestOutcomeRuntime();
  const platform = createTestPlatformRuntime();
  // 引用稳定，免得每帧重建仓储。
  const signer = createTestTradingSigner();
  const withRuntime = (node: ReactElement) => (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, platform),
          bindRuntime(perpsRuntimeSlot, perpsRuntime),
          bindRuntime(spotRuntimeSlot, spotRuntime),
          bindRuntime(outcomeRuntimeSlot, outcomeRuntime),
        ]}
      >
        <TestAccountProvider platform={platform} signer={signer}>
          <TradingWriteIntentProvider renderExplainer={() => null}>
            {node}
          </TradingWriteIntentProvider>
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
  const view = renderWithI18n(withRuntime(ui));
  return { ...view, rerender: (next: ReactElement) => view.rerender(withRuntime(next)) };
}

const market = {
  coin: "ETH",
  displayName: "ETH-USDC",
  formatOfficialPriceFormatted: (value: { toFixed: (digits: number) => string }) =>
    value.toFixed(1),
  formatOfficialPriceForDisplay: (value: { toFixed: (digits: number) => string }) =>
    value.toFixed(1),
  formatOfficialPriceFormattedForDisplay: (value: { toFixed: (digits: number) => string }) =>
    value.toFixed(1),
  formatSize: (value: { toFixed: (digits: number) => string }) => value.toFixed(4),
  formatSizeFormatted: (value: { toFixed: (digits: number) => string }) => value.toFixed(4),
  formatSizeForDisplay: (value: { toFixed: (digits: number) => string }) => value.toFixed(4),
};

function perpRows(order: Order): AccountOpenOrderRow[] {
  return [
    {
      type: "perps",
      side: order.side,
      marketKey: "perp:ETH",
      marketLabel: market.displayName,
      order,
      market: market as never,
    },
  ];
}

function parentOrder(legs: ConstructorParameters<typeof Order>[0]["attachedTpslLegs"]): Order {
  return new Order({
    oid: 1,
    coin: "ETH",
    side: "buy",
    limitPrice: "1700",
    size: "0.01",
    originalSize: "0.01",
    timestamp: 1,
    reduceOnly: false,
    orderType: "Limit",
    triggerCondition: "N/A",
    triggerPrice: "0",
    tif: "Gtc",
    isPositionTpsl: false,
    ...(legs === undefined ? {} : { attachedTpslLegs: legs }),
  });
}

describe("AttachedTpslCell", () => {
  afterEach(cleanup);

  it("有 attached leg 时提供唯一 View 入口", () => {
    const onView = vi.fn();
    render(
      <AttachedTpslCell
        order={parentOrder([
          {
            kind: "takeProfit",
            execution: "market",
            triggerCondition: "Price above 2000",
            triggerPrice: "2000",
            limitPrice: "1800",
            size: "0.01",
          },
        ])}
        onView={onView}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "View attached TP/SL" }));

    expect(onView).toHaveBeenCalledOnce();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("详情按 TP → SL 展示；Market 不把保护 limitPx 当订单价", () => {
    const order = parentOrder([
      {
        kind: "stopLoss",
        execution: "market",
        triggerCondition: "Price below 1600",
        triggerPrice: "1600",
        limitPrice: "1440",
        size: "0.01",
      },
      {
        kind: "takeProfit",
        execution: "limit",
        triggerCondition: "Price above 2000",
        triggerPrice: "2000",
        limitPrice: "1995",
        size: "0.01",
      },
    ]);
    const onClose = vi.fn();
    render(<AttachedTpslDialog order={order} market={market as never} onClose={onClose} />);

    expect(screen.getByRole("heading", { name: "ETH-USDC Attached TP/SL" })).toBeTruthy();
    const legs = screen.getAllByTestId("attached-tpsl-leg");
    expect(legs).toHaveLength(2);
    expect(legs[0]?.textContent).toContain("Take Profit");
    expect(legs[0]?.textContent).toContain("Limit");
    expect(legs[0]?.textContent).toContain("Price above 2000");
    expect(legs[0]?.textContent).toContain("2000.0");
    expect(legs[0]?.textContent).toContain("1995.0");
    expect(legs[0]?.textContent).toContain("0.0100");
    expect(legs[1]?.textContent).toContain("Stop Loss");
    expect(legs[1]?.textContent).toContain("Market");
    expect(legs[1]?.textContent).not.toContain("1440.0");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("双腿：父单摘要与 OCO 说明（完全成交后挂出、一腿成交撤另一腿）", () => {
    const order = parentOrder([
      {
        kind: "takeProfit",
        execution: "market",
        triggerCondition: "Price above 2000",
        triggerPrice: "2000",
        limitPrice: "1800",
        size: "0.01",
      },
      {
        kind: "stopLoss",
        execution: "market",
        triggerCondition: "Price below 1600",
        triggerPrice: "1600",
        limitPrice: "1440",
        size: "0.01",
      },
    ]);
    render(<AttachedTpslDialog order={order} market={market as never} onClose={vi.fn()} />);

    const parent = screen.getByTestId("attached-tpsl-parent").textContent ?? "";
    expect(parent).toContain("Limit");
    expect(parent).toContain("Long");
    expect(parent).toContain("0.0100");
    expect(parent).toContain("1700.0");
    const description = screen.getByRole("dialog").textContent ?? "";
    expect(description).toContain("completely filled");
    expect(description).toContain("the other is canceled");
  });

  it.each([
    { kind: "takeProfit" as const, word: "Take Profit" },
    { kind: "stopLoss" as const, word: "Stop Loss" },
  ])("单腿 $kind：只说挂出该腿，没有 OCO 句", ({ kind, word }) => {
    const order = parentOrder([
      {
        kind,
        execution: "market",
        triggerCondition: "Price above 2000",
        triggerPrice: "2000",
        limitPrice: "1800",
        size: "0.01",
      },
    ]);
    render(<AttachedTpslDialog order={order} market={market as never} onClose={vi.fn()} />);

    const text = screen.getByRole("dialog").textContent ?? "";
    expect(text).toContain(`the ${word} below will be placed`);
    expect(text).not.toContain("canceled");
  });

  it("单腿只展示该腿，当前父单消失时关闭详情", () => {
    const order = parentOrder([
      {
        kind: "stopLoss",
        execution: "market",
        triggerCondition: "Price below 1600",
        triggerPrice: "1600",
        limitPrice: "1440",
        size: "0.01",
      },
    ]);
    const view = render(
      <AttachedTpslDialog order={order} market={market as never} onClose={vi.fn()} />,
    );
    expect(screen.getAllByTestId("attached-tpsl-leg")).toHaveLength(1);
    expect(screen.queryByText("Take Profit")).toBeNull();

    view.rerender(<AttachedTpslDialog order={undefined} market={undefined} onClose={vi.fn()} />);

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([
    { label: "普通单", orderType: "Limit", triggerCondition: "N/A" },
    { label: "顶层 trigger 单", orderType: "Stop Market", triggerCondition: "Price below 1600" },
  ])("Open Orders 的 $label 无 attached legs 时只有占位", ({ orderType, triggerCondition }) => {
    render(
      <OpenOrdersView
        read={{ kind: "ready", rows: [] }}
        {...NO_SORTING}
        rows={perpRows(new Order({ ...parentOrder([]), orderType, triggerCondition }))}
      />,
    );

    const cell = screen.getByTestId("order-tpsl");
    expect(cell.textContent).toBe("--");
    expect(cell.querySelector("button")).toBeNull();
  });

  it("Open Orders 同 oid 刷新读取最新腿，父单消失后关闭", () => {
    const attached = (triggerPrice: string): Order =>
      parentOrder([
        {
          kind: "takeProfit",
          execution: "market",
          triggerCondition: `Price above ${triggerPrice}`,
          triggerPrice,
          limitPrice: "1800",
          size: "0.01",
        },
      ]);
    const view = render(
      <OpenOrdersView
        read={{ kind: "ready", rows: [] }}
        rows={perpRows(attached("2000"))}
        {...NO_SORTING}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "View attached TP/SL" }));
    expect(screen.getByTestId("attached-tpsl-leg").textContent).toContain("2000.0");

    view.rerender(
      <OpenOrdersView
        read={{ kind: "ready", rows: [] }}
        rows={perpRows(attached("2100"))}
        {...NO_SORTING}
      />,
    );
    expect(screen.getByTestId("attached-tpsl-leg").textContent).toContain("2100.0");

    view.rerender(<OpenOrdersView read={{ kind: "ready", rows: [] }} rows={[]} {...NO_SORTING} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
