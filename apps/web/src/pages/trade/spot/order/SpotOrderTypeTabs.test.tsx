// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { seedSpotOrderDraft, SpotMarket, spotOrderDraftTestDriver } from "@sigla/spot/testing";

import { cleanup, fireEvent, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import { renderWithSpotOrderTicket } from "../SpotOrderTicketContext.fixture";
import { SpotOrderTypeTabs } from "./SpotOrderTypeTabs";

Element.prototype.hasPointerCapture = vi.fn(() => false);
Element.prototype.setPointerCapture = vi.fn();
Element.prototype.releasePointerCapture = vi.fn();
Element.prototype.scrollIntoView = vi.fn();

const market = new SpotMarket({
  name: "HYPE",
  tokenIdx: 150,
  assetIndex: 1035,
  wsCoin: "@1035",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x00000000000000000000000000000001",
  isCanonical: false,
  isStrict: false,
});

function activate(element: Element): void {
  fireEvent.pointerDown(element, { button: 0, ctrlKey: false });
  fireEvent.mouseDown(element, { button: 0, ctrlKey: false });
  fireEvent.mouseUp(element, { button: 0, ctrlKey: false });
  fireEvent.click(element);
}

beforeEach(() => {
  seedSpotOrderDraft({ orderType: "limit" });
});

afterEach(() => {
  cleanup();
});

describe("SpotOrderTypeTabs", () => {
  it("按 Market、Limit、Pro 顺序展示顶层订单类型", () => {
    renderWithSpotOrderTicket(<SpotOrderTypeTabs />, { market });

    const [marketTab, limitTab] = screen.getAllByRole("tab");
    const proTab = screen.getByTestId("spot-type-pro");
    // Pro 的 chevron 是 svg，不进 textContent。
    expect([marketTab?.textContent, limitTab?.textContent, proTab.textContent]).toEqual([
      "Market",
      "Limit",
      "Pro",
    ]);
  });

  it("Pro 只按官方相对顺序展示已实现的 Chase / Scale / TWAP", () => {
    renderWithSpotOrderTicket(<SpotOrderTypeTabs />, { market });
    activate(screen.getByTestId("spot-type-pro"));

    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Chase",
      "Scale",
      "TWAP",
      // 末项 Learn More（官方同位，SIGLA-1111）：开说明弹窗，不是订单类型。
      "Learn More",
    ]);
    expect(screen.queryByText("Stop Limit")).toBeNull();
    expect(screen.queryByText("Stop Market")).toBeNull();
    // 反向断言（SIGLA-373）：官方现货 Pro 三次确认都只有 Chase / Scale / TWAP，
    // perps 的 Trailing Stop 不得顺手推到现货面。
    expect(screen.queryByText("Trailing Stop")).toBeNull();
  });

  it("选择 Chase 后入口显示 Chase", () => {
    renderWithSpotOrderTicket(<SpotOrderTypeTabs />, { market });
    activate(screen.getByTestId("spot-type-pro"));
    activate(screen.getByText("Chase"));

    expect(screen.getByTestId("spot-type-pro").textContent).toContain("Chase");
  });

  it("选择 TWAP 后入口显示 TWAP", () => {
    renderWithSpotOrderTicket(<SpotOrderTypeTabs />, { market });
    activate(screen.getByTestId("spot-type-pro"));
    activate(screen.getByText("TWAP"));

    expect(spotOrderDraftTestDriver.read().orderType).toBe("twap");
    expect(screen.getByTestId("spot-type-pro").textContent).toContain("TWAP");
  });

  it("选择 Scale 后入口显示 Scale", () => {
    renderWithSpotOrderTicket(<SpotOrderTypeTabs />, { market });
    activate(screen.getByTestId("spot-type-pro"));
    activate(screen.getByText("Scale"));

    expect(spotOrderDraftTestDriver.read().orderType).toBe("scale");
    expect(screen.getByTestId("spot-type-pro").textContent).toContain("Scale");

    activate(screen.getByRole("tab", { name: "Market" }));
    expect(spotOrderDraftTestDriver.read().orderType).toBe("market");
    expect(screen.getByTestId("spot-type-pro").textContent).toContain("Pro");
  });

  it("Learn More 打开 About Order Types：不改 ticket，5 个 tab 同序、默认选中当前类型", async () => {
    seedSpotOrderDraft({ orderType: "scale" });
    renderWithSpotOrderTicket(<SpotOrderTypeTabs />, { market });
    activate(screen.getByTestId("spot-type-pro"));
    expect(screen.getByTestId("spot-type-learn-more").hasAttribute("data-selected")).toBe(false);
    activate(screen.getByTestId("spot-type-learn-more"));

    const dialog = await screen.findByRole("dialog", { name: "About Order Types" });
    expect(spotOrderDraftTestDriver.read().orderType).toBe("scale");
    expect(screen.getByTestId("spot-type-pro").textContent).toContain("Scale");

    expect(
      within(dialog)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["Market", "Limit", "Chase", "Scale", "TWAP"]);
    expect(within(dialog).getByRole("tab", { selected: true }).textContent).toBe("Scale");
    expect(within(dialog).getByRole("tabpanel").textContent).toContain(
      "Multiple limit orders in a set price range.",
    );
  });
});
