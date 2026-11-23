// @vitest-environment jsdom
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { seedSpotOrderDraft, SpotMarket, spotOrderDraftTestDriver } from "@sigla/spot/testing";

import { cleanup, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { renderWithSpotOrderTicket } from "../SpotOrderTicketContext.fixture";
import { SpotPriceInput } from "./SpotPriceInput";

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

afterEach(() => {
  cleanup();
});

describe("SpotPriceInput", () => {
  // SIGLA-1102：聚焦中逐键即折叠前导零，不靠失焦 tick 规整顺带修掉。
  it("逐键 00.5 聚焦中即规整为 0.5", async () => {
    seedSpotOrderDraft({ orderType: "limit", price: "" }, market.wsCoin);
    const user = userEvent.setup();
    renderWithSpotOrderTicket(<SpotPriceInput market={market} error={undefined} />, { market });

    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Price" });
    // Limit 面载入即预填 mid（SIGLA-1105）：先清空再逐键。
    await user.clear(input);
    await user.type(input, "00.5");

    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("0.5");
    expect(spotOrderDraftTestDriver.read().price).toBe("0.5");
  });
});
