import { PerpMarket } from "@sigla/perps/testing";

// 三个 KlineChart 测试共用的市场：用**真** `PerpMarket`，不用 stub——读数行的价格格式化
// （展示精度、千分位、整数价补零）正是要验的行为，替身会把它一起替掉。

import { perpChartMarketView, type ChartMarketView } from "../../chartMarket";

export function fakePerpMarket(coin: string, szDecimals: number): PerpMarket {
  return new PerpMarket({
    coin,
    assetIndex: 0,
    szDecimals,
    maxLeverage: 20,
    onlyIsolated: false,
    isDelisted: false,
  });
}

/** KlineChart 现在收的是 chart 屏的市场适配面（SIGLA-597），底层仍是真 `PerpMarket`。 */
export function fakePerpChartMarket(coin: string, szDecimals: number): ChartMarketView {
  return perpChartMarketView(fakePerpMarket(coin, szDecimals));
}
