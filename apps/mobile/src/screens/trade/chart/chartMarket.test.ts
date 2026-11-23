import { describe, expect, it } from "vitest";

import { PerpMarket } from "@sigla/perps/testing";

import { perpChartMarketView } from "./chartMarket";

describe("perpChartMarketView", () => {
  it.each([
    ["ETH", "ETH"],
    ["ez:ETH", "ETH"],
    ["xyz:TSLA", "TSLA"],
  ])("图表盘口与成交 %s 用 base 单位，行情身份与头部显示名不变", (coin, baseLabel) => {
    const market = new PerpMarket({
      coin,
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 20,
      onlyIsolated: false,
      isDelisted: false,
    });
    expect(perpChartMarketView(market)).toMatchObject({
      hlCoin: coin,
      displayName: `${coin}-USDC`,
      baseLabel,
    });
  });
});
