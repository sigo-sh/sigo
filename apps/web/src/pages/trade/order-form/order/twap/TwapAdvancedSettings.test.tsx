// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { PerpMarket, seedOrderDraft } from "@sigla/perps/testing";
import { TooltipProvider } from "@sigla/uikit/ui/tooltip";

import { cleanup, fireEvent, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { renderWithPerpsOrderTicket } from "../../PerpsOrderTicketContext.fixture";
import { TwapAdvancedSettings } from "./TwapAdvancedSettings";

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

const TRIGGER_TOOLTIP = "TWAP will be triggered when the mark price reaches this value.";
const BOUND_TOOLTIP = "TWAP is terminated when the mark price reaches this value.";

function renderAdvanced(side: "buy" | "sell"): void {
  renderWithPerpsOrderTicket(
    <TooltipProvider>
      <TwapAdvancedSettings entryMode="single-submit" side={side} />
    </TooltipProvider>,
    { market },
  );
  fireEvent.click(screen.getByTestId("twap-advanced-checkbox"));
}

beforeEach(() => seedOrderDraft({ tab: "twap" }));
afterEach(() => {
  cleanup();
  seedOrderDraft();
});

describe("TwapAdvancedSettings tooltips", () => {
  it("Trigger Price 与 Max Price 标签带官方口径 Tooltip（买入）", async () => {
    renderAdvanced("buy");

    fireEvent.focus(screen.getByText("Trigger Price"));
    expect((await screen.findAllByText(TRIGGER_TOOLTIP)).length).toBeGreaterThan(0);

    fireEvent.focus(screen.getByText("Max Price"));
    expect((await screen.findAllByText(BOUND_TOOLTIP)).length).toBeGreaterThan(0);
  });

  it("Min Price 标签带与 Max Price 同一句释义（卖出）", async () => {
    renderAdvanced("sell");

    fireEvent.focus(screen.getByText("Min Price"));
    expect((await screen.findAllByText(BOUND_TOOLTIP)).length).toBeGreaterThan(0);
  });
});
