// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useTradeBotDock } from "@/platform/bot/tradeBotDock";
import { act, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { OrderPanelShell } from "./OrderPanelShell";

vi.mock("@/layout/components/TradeSettingsEntry", () => ({
  TradeSettingsEntry: () => <button type="button" data-testid="trade-settings-trigger" />,
}));

function renderShell() {
  return render(
    <OrderPanelShell botPanel={<p>bot body</p>}>
      <p>form body</p>
    </OrderPanelShell>,
  );
}

beforeEach(() => {
  useTradeBotDock.setState({ tab: "order", botId: null, attachments: [] });
});

describe("OrderPanelShell", () => {
  it("页签头 Order / Bot 两项，默认 Order；右端挂交易设置齿轮，正文在内容区", () => {
    renderShell();

    const tabs = screen.getByRole("tablist", { name: "Order panel" });
    expect(tabs.querySelectorAll('[role="tab"]')).toHaveLength(2);
    expect(screen.getByRole("tab", { name: "Order" }).getAttribute("aria-selected")).toBe("true");
    expect(
      screen.getByTestId("order-panel-tabs").contains(screen.getByTestId("trade-settings-trigger")),
    ).toBe(true);
    expect(screen.getByText("form body")).toBeTruthy();
    expect(screen.queryByText("bot body")).toBeNull();
  });

  it("点 Bot 切到 Bot 内容，下单表单只藏不卸载（草稿不丢）", () => {
    renderShell();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Bot" }));
    fireEvent.click(screen.getByRole("tab", { name: "Bot" }));

    expect(screen.getByText("bot body")).toBeTruthy();
    expect(screen.getByText("form body").parentElement?.className).toContain("hidden");
    expect(useTradeBotDock.getState().tab).toBe("bot");
  });

  it("外部入口（openBot）把 tab 切到 Bot", () => {
    renderShell();
    act(() => useTradeBotDock.getState().openBot());
    expect(screen.getByText("bot body")).toBeTruthy();
  });
});
