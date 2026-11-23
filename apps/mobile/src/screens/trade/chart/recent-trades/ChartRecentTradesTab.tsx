// 行情详情屏 · 最近成交 tab 的 perps 容器 —— 订阅归 @sigla/perps，摆放归共用的 ChartRecentTradesView。
import { useOrderBookPriceFormatterState, useRecentTrades, type PerpMarket } from "@sigla/perps";

import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { perpChartMarketView } from "../chartMarket";
import { ChartRecentTradesContent } from "../ChartRecentTradesView";

export function ChartRecentTradesTab({ market }: { market: PerpMarket }) {
  const demand = useScreenDemand();
  const result = useRecentTrades(market.coin, demand);
  const priceFormatting = useOrderBookPriceFormatterState(market, demand);

  return (
    <ChartRecentTradesContent
      market={perpChartMarketView(market)}
      result={result}
      formatPrice={priceFormatting.formatPrice}
      isReferencePriceReady={priceFormatting.isReferencePriceReady}
    />
  );
}
