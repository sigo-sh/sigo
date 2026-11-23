import { describe, expect, it } from "vitest";

import {
  OUTCOME_MIN_NOTIONAL,
  OUTCOME_SZ_DECIMALS,
  OutcomeMarket,
} from "../../domain/entities/OutcomeMarket";
import {
  projectOutcomeBookSide,
  projectOutcomePriceSide,
  projectOutcomeTradesSide,
} from "./projectOutcomeMarketSide";

const market = new OutcomeMarket({
  outcomeId: 7003,
  name: "Fixture",
  questionName: "Question",
  quoteToken: "USDC",
  szDecimals: OUTCOME_SZ_DECIMALS,
  minNotional: OUTCOME_MIN_NOTIONAL,
});

describe("Outcome Yes/No market projection", () => {
  it("mirrors grouped Yes levels into ordered No levels without changing sizes", () => {
    const yes = {
      coin: market.yesCoin,
      time: 1,
      bids: [
        { px: "0.42", sz: "2" },
        { px: "0.41", sz: "3" },
      ],
      asks: [
        { px: "0.44", sz: "4" },
        { px: "0.45", sz: "5" },
      ],
    };

    expect(projectOutcomeBookSide(yes, market, "no")).toEqual({
      coin: market.noCoin,
      time: 1,
      bids: [
        { px: "0.56", sz: "4" },
        { px: "0.55", sz: "5" },
      ],
      asks: [
        { px: "0.58", sz: "2" },
        { px: "0.59", sz: "3" },
      ],
    });
    expect(projectOutcomeBookSide(yes, market, "yes")).toBe(yes);
  });

  it("mirrors mid and trades with side inversion", () => {
    expect(projectOutcomePriceSide(market.clampPrice("0.42"), "no").toFixed()).toBe("0.58");
    expect(
      projectOutcomeTradesSide(
        [
          {
            coin: market.yesCoin,
            px: "0.42",
            sz: "2",
            side: "buy",
            hash: "0xtrade",
            time: 1,
          },
        ],
        market,
        "no",
      ),
    ).toEqual([
      { coin: market.noCoin, px: "0.58", sz: "2", side: "sell", hash: "0xtrade", time: 1 },
    ]);
  });
});
