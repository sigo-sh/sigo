import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  createHlBookGroupingOptions,
  createHlBookGroupingPreferenceKey,
} from "@sigla/shared-kernel";

import { SpotMarket } from "../../domain/entities/SpotMarket";
import { createSpotOrderBookPolicy } from "./spotOrderBookPolicy";

function hypeMarket(): SpotMarket {
  return new SpotMarket({
    name: "HYPE",
    tokenIdx: 150,
    assetIndex: 107,
    wsCoin: "@107",
    szDecimals: 2,
    quote: "USDC",
    quoteTokenIdx: 0,
    tokenId: "0x7317beb7",
    isCanonical: false,
    isStrict: false,
  });
}

describe("Spot order book grouping policy", () => {
  it("projects HYPE/USDC candidates with Spot precision and full-book default", () => {
    const description = createSpotOrderBookPolicy("mainnet").describe(hypeMarket());
    expect(description.maxDecimalPlaces).toBe(6);
    expect(description.defaultGrouping.id).toBe("full");
    expect(
      createHlBookGroupingOptions(new BigNumber("38.12"), description.maxDecimalPlaces).map(
        ({ label }) => label,
      ),
    ).toEqual(["0.001", "0.002", "0.005", "0.01", "0.1", "1"]);
  });

  it("uses network + raw Spot coin and cannot collide with Perps or Outcome identities", () => {
    const policy = createSpotOrderBookPolicy("testnet");
    const identity = policy.describe(hypeMarket()).identity;
    expect(identity).toEqual({ network: "testnet", rawCoin: "@107" });
    expect(createHlBookGroupingPreferenceKey(identity)).not.toBe(
      createHlBookGroupingPreferenceKey({ network: "testnet", rawCoin: "HYPE" }),
    );
    expect(createHlBookGroupingPreferenceKey(identity)).not.toBe(
      createHlBookGroupingPreferenceKey({ network: "testnet", rawCoin: "xyz:HYPE" }),
    );
  });

  it("reads best bid only from the Spot snapshot and rejects invalid prices", () => {
    const policy = createSpotOrderBookPolicy("testnet");
    expect(policy.bestBid({ coin: "@107", time: 1, bids: [], asks: [] })).toBeUndefined();
    expect(
      policy
        .bestBid({ coin: "@107", time: 1, bids: [{ px: "38.12", sz: "1" }], asks: [] })
        ?.toFixed(),
    ).toBe("38.12");
  });
});
