import { describe, expect, it } from "vitest";

import { PerpMarket } from "../../domain/entities/PerpMarket";
import { perpCoinIdentity, perpMarketIdentity } from "./perpMarketIdentity";

function market(coin: string, perpDex?: string): PerpMarket {
  return new PerpMarket({
    coin,
    ...(perpDex === undefined ? {} : { perpDex }),
    assetIndex: 0,
    szDecimals: 3,
    maxLeverage: 10,
    onlyIsolated: false,
    isDelisted: false,
  });
}

describe("perp Market Identity（ADR-0180 §5）", () => {
  it.each([
    ["主 DEX 恒 USDC", market("ETH"), undefined, "ETH-USDC"],
    ["HIP-3 用 dex 抵押币符号", market("ez:ETH", "ez"), "EZSUSD", "ETH-EZSUSD"],
    ["HIP-3 抵押币解析不到只显示 base，不臆造 USDC", market("ez:ETH", "ez"), undefined, "ETH"],
  ] as const)("%s", (_case, perp, quote, displayName) => {
    expect(perpMarketIdentity(perp, quote)).toEqual({
      kind: "perp",
      locator: perp.coin,
      displayName,
      logo: { kind: "perp", coin: perp.coin },
    });
  });

  it("市场未解析时凭 coin 得名", () => {
    expect(perpCoinIdentity("xyz:TSLA")).toEqual({
      kind: "perp",
      locator: "xyz:TSLA",
      displayName: "TSLA",
      logo: { kind: "perp", coin: "xyz:TSLA" },
    });
  });
});
