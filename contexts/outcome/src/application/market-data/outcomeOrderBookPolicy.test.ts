import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { createHlBookGroupingOptions } from "@sigla/shared-kernel";

import {
  OUTCOME_MIN_NOTIONAL,
  OUTCOME_SZ_DECIMALS,
  OutcomeMarket,
} from "../../domain/entities/OutcomeMarket";
import { createOutcomeOrderBookPolicy, OUTCOME_BOOK_MAX_DECIMALS } from "./outcomeOrderBookPolicy";

function market(): OutcomeMarket {
  return new OutcomeMarket({
    outcomeId: 7003,
    name: "Yes",
    questionName: "Fixture",
    quoteToken: "USDC",
    szDecimals: OUTCOME_SZ_DECIMALS,
    minNotional: OUTCOME_MIN_NOTIONAL,
  });
}

function labels(bestBid: string): ReadonlyArray<string> {
  const description = createOutcomeOrderBookPolicy("testnet").describe(market());
  return createHlBookGroupingOptions(
    new BigNumber(bestBid),
    description.maxDecimalPlaces,
    description.candidates === undefined ? {} : { candidates: description.candidates },
  ).map((option) => option.label);
}

describe("Outcome order book grouping policy", () => {
  it("uses raw Yes coin, dedicated five-decimal precision and sig:3 default", () => {
    const description = createOutcomeOrderBookPolicy("testnet").describe(market());
    expect(description.identity).toEqual({ network: "testnet", rawCoin: "#70030" });
    expect(description.maxDecimalPlaces).toBe(OUTCOME_BOOK_MAX_DECIMALS);
    expect(description.defaultGrouping.id).toBe("sig:3");
  });

  it("projects the confirmed six Outcome candidates at ordinary probability prices", () => {
    expect(labels("0.5")).toEqual(["0.00001", "0.00002", "0.00005", "0.0001", "0.001", "0.01"]);
  });

  it.each([
    ["0.05", ["0.00001", "0.0001", "0.001"]],
    ["0.005", ["0.00001", "0.0001"]],
    ["0.0005", ["0.00001"]],
  ])("shrinks equivalent candidates at best bid %s", (bestBid, expected) => {
    expect(labels(bestBid)).toEqual(expected);
  });
});
