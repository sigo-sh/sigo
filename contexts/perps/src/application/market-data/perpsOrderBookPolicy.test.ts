import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { createHlBookGroupingOptions } from "@sigla/shared-kernel";

import { PerpMarket } from "../../domain/entities/PerpMarket";
import { createPerpsOrderBookPolicy } from "./perpsOrderBookPolicy";

function market(coin: string, szDecimals: number): PerpMarket {
  return new PerpMarket({
    coin,
    assetIndex: 0,
    szDecimals,
    maxLeverage: 50,
    onlyIsolated: false,
    isDelisted: false,
  });
}

describe("Perps order book grouping policy", () => {
  it.each([
    [market("ETH", 4), "1881", ["0.1", "0.2", "0.5", "1", "10", "100"]],
    [market("BTC", 5), "63000", ["1", "2", "5", "10", "100", "1,000"]],
    [market("HYPE", 2), "57.37", ["0.001", "0.002", "0.005", "0.01", "0.1", "1"]],
    [market("PUMP", 0), "0.00277", ["0.000001", "0.00001", "0.0001"]],
  ])("projects official %s candidates", (perpMarket, bestBid, labels) => {
    const description = createPerpsOrderBookPolicy("mainnet").describe(perpMarket);
    expect(description.defaultGrouping.id).toBe("full");
    expect(
      createHlBookGroupingOptions(new BigNumber(bestBid), description.maxDecimalPlaces).map(
        ({ label }) => label,
      ),
    ).toEqual(labels);
  });

  it("uses network + raw Perps coin identity and rejects an invalid best bid", () => {
    const policy = createPerpsOrderBookPolicy("testnet");
    expect(policy.describe(market("ETH", 4)).identity).toEqual({
      network: "testnet",
      rawCoin: "ETH",
    });
    expect(policy.bestBid({ coin: "ETH", time: 1, bids: [], asks: [] })).toBeUndefined();
    expect(
      policy
        .bestBid({ coin: "ETH", time: 1, bids: [{ px: "1881", sz: "1" }], asks: [] })
        ?.toFixed(),
    ).toBe("1881");
  });
});
