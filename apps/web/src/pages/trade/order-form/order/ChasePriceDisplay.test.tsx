// @vitest-environment jsdom
import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { PerpMarket, seedOrderDraft } from "@sigla/perps/testing";

import { cleanup, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { renderWithPerpsOrderTicket } from "../PerpsOrderTicketContext.fixture";
import { ChasePriceDisplay } from "./ChasePriceDisplay";

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

beforeEach(() => seedOrderDraft());

afterEach(() => {
  cleanup();
  seedOrderDraft();
});

describe("ChasePriceDisplay", () => {
  it("以 info row 展示按 market 精度补零的 Chase 价格，不追加 USDC suffix", () => {
    seedOrderDraft({ tab: "chase", side: "buy" });
    renderWithPerpsOrderTicket(<ChasePriceDisplay market={market} />, {
      market,
      input: {
        bbo: { bid: new BigNumber("1897"), ask: new BigNumber("1897.1") },
        chase: {
          activeCount: 0,
          hasActiveFor: () => false,
          boundaryFor: () => ({ boundaryPrice: null, distanceExceeded: false, valid: true }),
        },
      },
    });

    expect(screen.getByText("Chase Price")).toBeTruthy();
    expect(screen.getByTestId("chase-price-display").textContent).toBe("1,897.0");
    expect(screen.queryByText("USDC")).toBeNull();
  });

  it("BBO 未到 ⇒ 印 —", () => {
    seedOrderDraft({ tab: "chase", side: "buy" });
    renderWithPerpsOrderTicket(<ChasePriceDisplay market={market} />, { market });

    expect(screen.getByTestId("chase-price-display").textContent).toBe("—");
  });
});
