import { describe, expect, it } from "vitest";

import { AccountSummary, makePosition, PerpMarket } from "@sigla/perps/testing";

import { projectAccountPositions } from "./accountPositionsProjection";

function market(coin: string): PerpMarket {
  return new PerpMarket({
    coin,
    assetIndex: 1,
    szDecimals: 2,
    maxLeverage: 20,
    onlyIsolated: false,
    isDelisted: false,
  });
}

const account = new AccountSummary({
  address: "0x0000000000000000000000000000000000000001",
  accountValue: "0",
  totalMarginUsed: "0",
  withdrawable: "0",
  positions: [],
});
const positions = [
  { position: makePosition({ coin: "ETH", signedSize: "1" }), market: market("ETH"), account },
  { position: makePosition({ coin: "SOL", signedSize: "-2" }), market: market("SOL"), account },
];

describe("projectAccountPositions", () => {
  it("Side 筛选按多空（多 = buy）、保留输入顺序，Market 选项来自未过滤全量", () => {
    const projection = projectAccountPositions(positions, { side: "sell", market: "all" });

    expect(projection.visibleRows.map((row) => row.position.coin)).toEqual(["SOL"]);
    expect(projection.marketOptions.map((option) => option.value)).toEqual([
      "market:perp:ETH",
      "market:perp:SOL",
    ]);
  });

  it("筛没了才叫 filtered-empty；没有持仓或没筛选都不是", () => {
    expect(
      projectAccountPositions(positions, { side: "all", market: "market:perp:BTC" })
        .isFilteredEmpty,
    ).toBe(true);
    expect(projectAccountPositions([], { side: "sell", market: "all" }).isFilteredEmpty).toBe(
      false,
    );
    expect(projectAccountPositions(positions, { side: "all", market: "all" }).isFilteredEmpty).toBe(
      false,
    );
  });
});
