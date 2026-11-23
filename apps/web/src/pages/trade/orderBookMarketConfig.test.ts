import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import { PerpMarket } from "@sigla/perps/testing";
import { SpotMarket } from "@sigla/spot/testing";

import { toOrderBookMarketConfig, type OrderBookMarketLike } from "./orderBookMarketConfig";

function fakeMarket(): OrderBookMarketLike {
  return {
    formatOfficialPriceFormatted: vi.fn((v: string) => `P(${v})`),
    formatSizeFormatted: vi.fn((v: string) => `S(${v})`),
    formatOrderBookQuoteValue: vi.fn((v: BigNumber) => `OBQ(${v.toFixed()})`),
  };
}

describe("toOrderBookMarketConfig", () => {
  it("币种标签直投影", () => {
    const config = toOrderBookMarketConfig(fakeMarket(), { baseCoin: "BTC", quoteCoin: "USDC" });
    expect(config.baseCoin).toBe("BTC");
    expect(config.quoteCoin).toBe("USDC");
  });

  it("三个 formatter 闭包委托给 entity 同名方法", () => {
    const market = fakeMarket();
    const config = toOrderBookMarketConfig(market, { baseCoin: "ETH", quoteCoin: "USDC" });

    expect(config.formatOfficialPrice("100")).toBe("P(100)");
    expect(config.formatSize("2.5")).toBe("S(2.5)");
    expect(config.formatOrderBookQuoteValue(new BigNumber("42"))).toBe("OBQ(42)");

    expect(market.formatOfficialPriceFormatted).toHaveBeenCalledWith("100");
    expect(market.formatSizeFormatted).toHaveBeenCalledWith("2.5");
    expect(market.formatOrderBookQuoteValue).toHaveBeenCalledWith(new BigNumber("42"));
  });

  it("formatSpread 缺省不产出，只在显式传入时覆盖价差格式化", () => {
    const market = fakeMarket();
    expect(
      toOrderBookMarketConfig(market, { baseCoin: "PURR", quoteCoin: "USDC" }).formatSpread,
    ).toBeUndefined();

    const config = toOrderBookMarketConfig(
      market,
      { baseCoin: "PURR", quoteCoin: "USDC" },
      (px) => `G(${px})`,
      (value) => `SP(${value.toFixed()})`,
    );
    expect(config.formatOfficialPrice("4.5")).toBe("G(4.5)");
    expect(config.formatSpread?.(new BigNumber("0.0457"))).toBe("SP(0.0457)");
  });

  /**
   * 真 entity 的回归闸：`formatSize` 必须落在**带千分位**的展示投影上。
   * 此前接的是 `formatSizeForDisplay`（无分隔符），盘口 SIZE/TOTAL 与 Trades SIZE
   * 三处同时缺千分位（SIGLA-232 / SIGLA-242 / SIGLA-210 第 2 条）；stub 版用例
   * 只验委托、验不出这一点，故这里用真 PerpMarket 断言输出串。
   */
  it("size 投影带千分位（真 PerpMarket）", () => {
    const market = new PerpMarket({
      coin: "kPEPE",
      assetIndex: 0,
      szDecimals: 0,
      maxLeverage: 10,
      onlyIsolated: false,
      isDelisted: false,
    });
    const config = toOrderBookMarketConfig(market, { baseCoin: "kPEPE", quoteCoin: "USDC" });

    expect(config.formatSize("11686709")).toBe("11,686,709");
    expect(config.formatSize("37862")).toBe("37,862");
    expect(config.formatSize("48")).toBe("48");
  });

  it("perps / spot quote-unit 投影共享 whole-USDC half-up 契约", () => {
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

    for (const market of [perpMarket, spotMarket]) {
      const config = toOrderBookMarketConfig(market, { baseCoin: "ETH", quoteCoin: "USDC" });
      expect(config.formatOrderBookQuoteValue(new BigNumber("116.96"))).toBe("117");
      expect(config.formatOrderBookQuoteValue(new BigNumber("419.52"))).toBe("420");
      expect(config.formatOrderBookQuoteValue(new BigNumber("2225.75"))).toBe("2,226");
      expect(config.formatOrderBookQuoteValue(new BigNumber("0.49"))).toBe("0");
      expect(config.formatOrderBookQuoteValue(new BigNumber("0.50"))).toBe("1");
    }
  });
});
