// 行情详情屏 · 最近成交 tab 的 spot 容器 —— `useSpotRecentTrades().rows` 是已投影的读模型
// （identity / Explorer 可追溯性归 entity），摆放全归共用的 ChartRecentTradesContent。
import {
  useSpotOrderBookPriceFormatterState,
  useSpotRecentTrades,
  type SpotMarket,
} from "@sigla/spot";

import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { spotChartMarketView } from "../chartMarket";
import { ChartRecentTradesContent } from "../ChartRecentTradesView";

export function SpotChartRecentTradesTab({ market }: { readonly market: SpotMarket }) {
  const demand = useScreenDemand();
  const { status, rows, retry } = useSpotRecentTrades(market.wsCoin, demand);
  const priceFormatting = useSpotOrderBookPriceFormatterState(market, demand);

  return (
    <ChartRecentTradesContent
      market={spotChartMarketView(market)}
      formatPrice={priceFormatting.formatPrice}
      isReferencePriceReady={priceFormatting.isReferencePriceReady}
      result={{
        status,
        trades: rows,
        retry,
      }}
    />
  );
}
