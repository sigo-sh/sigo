// @vitest-environment jsdom
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { orderDraftTestDriver, PerpMarket, seedOrderDraft } from "@sigla/perps/testing";

import { cleanup, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { renderWithPerpsOrderTicket as render } from "../PerpsOrderTicketContext.fixture";
import { PriceInput } from "./PriceInput";

const market = new PerpMarket({
  coin: "SOL",
  assetIndex: 5,
  szDecimals: 2,
  maxLeverage: 20,
  onlyIsolated: false,
  isDelisted: false,
});

describe("PriceInput", () => {
  afterEach(() => {
    cleanup();
    seedOrderDraft();
  });

  // SIGLA-1102：与 Size 框、HL 官方一致，逐键即折叠前导零，不等失焦。
  it("逐键 00.5 聚焦中即规整为 0.5", async () => {
    seedOrderDraft({ tab: "limit", price: "" });
    const user = userEvent.setup();
    render(<PriceInput market={market} />, { market, input: { mark: "150" } });

    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Price (USDC)" });
    await user.type(input, "00.5");

    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("0.5");
    expect(orderDraftTestDriver.read().price).toBe("0.5");
  });

  it("粘贴千分位 1,234.5 接纳为 1234.5，粘贴 0.5abc 整块拒收", async () => {
    seedOrderDraft({ tab: "limit", price: "" });
    const user = userEvent.setup();
    render(<PriceInput market={market} />, { market, input: { mark: "150" } });

    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Price (USDC)" });
    await user.click(input);
    await user.paste("1,234.5");
    expect(input.value).toBe("1234.5");

    await user.clear(input);
    await user.paste("0.5abc");
    expect(input.value).toBe("");
    expect(orderDraftTestDriver.read().price).toBe("");
  });
});
