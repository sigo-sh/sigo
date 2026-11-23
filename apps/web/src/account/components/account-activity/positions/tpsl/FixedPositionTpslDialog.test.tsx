// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { type PositionTpslFixedOrderSummary } from "@sigla/perps";
import { PerpMarket, Position } from "@sigla/perps/testing";

import { cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { FixedPositionTpslDialog } from "./FixedPositionTpslDialog";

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

function fixedOrder(
  overrides: Partial<PositionTpslFixedOrderSummary> = {},
): PositionTpslFixedOrderSummary {
  return {
    oid: 21,
    kind: "tp",
    orderType: "market",
    triggerPrice: "112,000",
    limitPrice: undefined,
    size: "0.1 BTC",
    ...overrides,
  };
}

afterEach(cleanup);

describe("FixedPositionTpslDialog", () => {
  it("列出 fixed TP/SL，并支持追加、单笔取消和全部取消", () => {
    const onAdd = vi.fn();
    const onCancelOrder = vi.fn();
    const onCancelAll = vi.fn();

    render(
      <FixedPositionTpslDialog
        position={position}
        market={market}
        orders={[
          fixedOrder(),
          fixedOrder({
            oid: 22,
            kind: "sl",
            orderType: "limit",
            triggerPrice: "94,500",
            limitPrice: "94,300",
            size: "0.2 BTC",
          }),
        ]}
        isPending={false}
        pendingOid={undefined}
        onAdd={onAdd}
        onCancelOrder={onCancelOrder}
        onCancelAll={onCancelAll}
        onOpenChange={vi.fn()}
      />,
    );

    expect(screen.getByRole("heading", { name: "Fixed Size TP/SL" })).toBeTruthy();
    expect(screen.getByText("BTC-USDC")).toBeTruthy();
    expect(screen.getByText("0.1 BTC")).toBeTruthy();
    expect(screen.getByText("112,000")).toBeTruthy();
    expect(screen.getAllByText("Market").length).toBeGreaterThan(0);
    expect(screen.getByText("0.2 BTC")).toBeTruthy();
    expect(screen.getByText("94,500")).toBeTruthy();
    expect(screen.getByText("94,300")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Add fixed-size TP/SL" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel fixed TP/SL 21" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel all fixed TP/SL" }));

    expect(onAdd).toHaveBeenCalledOnce();
    expect(onCancelOrder).toHaveBeenCalledWith(21);
    expect(onCancelAll).toHaveBeenCalledOnce();
  });

  it("没有 fixed TP/SL 时展示空态，且禁用 Cancel All", () => {
    render(
      <FixedPositionTpslDialog
        position={position}
        market={market}
        orders={[]}
        isPending={false}
        pendingOid={undefined}
        onAdd={vi.fn()}
        onCancelOrder={vi.fn()}
        onCancelAll={vi.fn()}
        onOpenChange={vi.fn()}
      />,
    );

    expect(screen.getByText("No fixed-size TP/SL orders")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Cancel all fixed TP/SL" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});
