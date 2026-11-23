// 行情详情屏 · 盘口 tab 的 perps 容器 —— 订阅 + 投影，摆放全归共用的 ChartOrderBookView。
import {
  useLastPriceChange,
  useOrderBookPriceFormatterState,
  usePerpsOrderBook,
  type PerpMarket,
} from "@sigla/perps";
import { isHlOrderBookRenderable, projectOrderBook } from "@sigla/shared-kernel";

import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { OrderBookStatePlaceholder } from "../../OrderBookGroupingSelector";
import { perpChartMarketView } from "../chartMarket";
import { CHART_ORDER_BOOK_DEPTH, ChartOrderBookView } from "../ChartOrderBookView";

export function ChartOrderBookTab({ market }: { market: PerpMarket }) {
  const demand = useScreenDemand();
  const orderBook = usePerpsOrderBook(market, demand);
  const { lastPx, direction } = useLastPriceChange(market.coin, demand);
  const priceFormatting = useOrderBookPriceFormatterState(market, demand);
  const snapshot =
    isHlOrderBookRenderable(orderBook) && priceFormatting.isReferencePriceReady
      ? orderBook.snapshot
      : undefined;

  return (
    <ChartOrderBookView
      market={perpChartMarketView(market)}
      formatPrice={priceFormatting.formatPrice}
      book={
        snapshot === undefined
          ? null
          : projectOrderBook(snapshot.bids, snapshot.asks, CHART_ORDER_BOOK_DEPTH)
      }
      placeholder={<OrderBookStatePlaceholder state={orderBook} />}
      lastPx={lastPx}
      direction={direction}
    />
  );
}
