import { useState } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { PerpMarket } from "@sigla/perps/testing";
import { SpotMarket } from "@sigla/spot/testing";
import { TooltipProvider } from "@sigla/uikit/ui/tooltip";
import { OrderBookWidget, type OrderBookSizeUnit } from "@sigla/widgets";

import { toOrderBookMarketConfig } from "./orderBookMarketConfig";

const i18n = setupI18n({ locale: "en", messages: { en: {} } });
const grouping = { options: [], selectedOptionId: undefined, disabled: true, onSelect: vi.fn() };
const asks = [{ px: "100", sz: "22.2575" }];
const bids = [{ px: "100", sz: "1.1696" }];

function cellText(scope: HTMLElement, side: "bid" | "ask", column: "size" | "total"): string {
  const row = within(scope)
    .getAllByTestId("order-book-row")
    .find(
      (candidate) =>
        candidate.getAttribute("data-side") === side && !candidate.hasAttribute("data-empty"),
    );
  return within(row as HTMLElement).getByTestId(`order-book-${column}`).textContent ?? "";
}

function assertQuoteRows(scope: HTMLElement): void {
  expect(cellText(scope, "bid", "size")).toBe("117");
  expect(cellText(scope, "bid", "total")).toBe("117");
  expect(cellText(scope, "ask", "size")).toBe("2,226");
  expect(cellText(scope, "ask", "total")).toBe("2,226");
}

describe("Order Book quote-unit market adapter → widget row", () => {
  it("perps 与 spot 的真实 market formatter 均渲染 whole-USDC half-up 与千分位", () => {
    const perpMarket = new PerpMarket({
      coin: "ETH",
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 25,
      onlyIsolated: false,
      isDelisted: false,
    });
    const spotMarket = new SpotMarket({
      name: "ETH",
      tokenIdx: 151,
      assetIndex: 1036,
      wsCoin: "@1036",
      szDecimals: 4,
      quote: "USDC",
      quoteTokenIdx: 0,
      tokenId: "0x00000000000000000000000000000002",
      isCanonical: false,
      isStrict: false,
    });

    function Books() {
      const [sizeUnit, setSizeUnit] = useState<OrderBookSizeUnit>("base");
      return (
        <>
          <div data-testid="perp-book">
            <OrderBookWidget
              spreadMetrics={{ spread: null, spreadPct: null }}
              asks={asks}
              bids={bids}
              market={toOrderBookMarketConfig(perpMarket, {
                baseCoin: "ETH",
                quoteCoin: "USDC",
              })}
              grouping={grouping}
              sizeUnit={sizeUnit}
              onSizeUnitChange={setSizeUnit}
            />
          </div>
          <div data-testid="spot-book">
            <OrderBookWidget
              spreadMetrics={{ spread: null, spreadPct: null }}
              asks={asks}
              bids={bids}
              market={toOrderBookMarketConfig(spotMarket, {
                baseCoin: "ETH",
                quoteCoin: "USDC",
              })}
              grouping={grouping}
              sizeUnit={sizeUnit}
              onSizeUnitChange={setSizeUnit}
            />
          </div>
        </>
      );
    }

    render(
      <I18nProvider i18n={i18n}>
        <TooltipProvider>
          <Books />
        </TooltipProvider>
      </I18nProvider>,
    );

    fireEvent.keyDown(within(screen.getByTestId("perp-book")).getByTestId("unit-select"), {
      key: "ArrowDown",
    });
    fireEvent.click(screen.getByRole("option", { name: "USDC" }));

    assertQuoteRows(screen.getByTestId("perp-book"));
    assertQuoteRows(screen.getByTestId("spot-book"));
  });
});
