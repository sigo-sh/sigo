// @vitest-environment jsdom
/**
 * QuickOrderController × 下架市场（SIGLA-863）：HL 下架后不再接受任何新订单，
 * 「+」菜单与悬浮 Quick Order 都不渲染；偏好设置仍可用。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { PerpMarket } from "@sigla/perps/testing";

import { cleanup, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { QuickOrderController } from "./QuickOrderController";

vi.mock("./useQuickOrderController", () => ({
  useQuickOrderController: () => ({
    effectivePlusEnabled: true,
    showFloating: true,
    selection: { status: "valid", price: "1800" },
    preferences: { floatingPosition: null },
    floatingAmount: "",
    floatingBuyDisabled: false,
    floatingSellDisabled: false,
    isSubmitting: false,
    ticket: null,
    ticketCanSubmit: false,
    pendingConfirmation: null,
    confirmState: "idle",
  }),
}));
vi.mock("./QuickOrderSettings", () => ({
  QuickOrderSettings: () => <span data-testid="quick-order-settings" />,
}));
vi.mock("./QuickOrderMenu", () => ({
  QuickOrderMenu: () => <span data-testid="quick-order-menu" />,
}));
vi.mock("./FloatingQuickOrder", () => ({
  FloatingQuickOrder: () => <span data-testid="floating-quick-order" />,
}));
vi.mock("./QuickOrderDialog", () => ({ QuickOrderDialog: () => null }));
vi.mock("../../OrderConfirmDialog", () => ({ OrderConfirmDialog: () => null }));

function perpMarket(isDelisted: boolean): PerpMarket {
  return new PerpMarket({
    coin: isDelisted ? "MATIC" : "ETH",
    assetIndex: 3,
    szDecimals: 1,
    maxLeverage: 20,
    onlyIsolated: false,
    isDelisted,
  });
}

function renderController(
  market: PerpMarket,
  portalContainer: HTMLElement | null = document.body,
): void {
  render(
    <QuickOrderController
      market={market}
      markPrice="1800"
      midPrice="1800"
      point={{ rawPrice: 1800, time: 1_700_000_000, anchorY: 160 }}
      settingsAnchor={null}
      onDismissPoint={vi.fn()}
      onDismissSettings={vi.fn()}
      onDrawHorizontalLine={vi.fn()}
      portalContainer={portalContainer}
    />,
  );
}

afterEach(cleanup);

describe("QuickOrderController", () => {
  it("正常市场渲染「+」菜单与悬浮 Quick Order", () => {
    renderController(perpMarket(false));

    expect(screen.getByTestId("quick-order-menu")).toBeTruthy();
    expect(screen.getByTestId("floating-quick-order")).toBeTruthy();
  });

  it("图表容器未登记前不渲染悬浮 Quick Order（定位基准缺席）", () => {
    renderController(perpMarket(false), null);

    expect(screen.getByTestId("quick-order-menu")).toBeTruthy();
    expect(screen.queryByTestId("floating-quick-order")).toBeNull();
  });

  it("下架市场不渲染任何下单入口，只留偏好设置", () => {
    renderController(perpMarket(true));

    expect(screen.queryByTestId("quick-order-menu")).toBeNull();
    expect(screen.queryByTestId("floating-quick-order")).toBeNull();
    expect(screen.getByTestId("quick-order-settings")).toBeTruthy();
  });
});
