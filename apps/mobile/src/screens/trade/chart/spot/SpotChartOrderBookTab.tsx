// 行情详情屏 · 盘口 tab 的 spot 容器 —— 订阅 + 投影，摆放全归共用的 ChartOrderBookView。
// 档位聚合入口与 Trade 现货盘口共用同一状态面（`useSpotOrderBookSelection`），本屏只读、档位不可点。
import { isHlOrderBookRenderable, projectOrderBook } from "@sigla/shared-kernel";
import {
  useSpotLastPriceChange,
  useSpotOrderBook,
  useSpotOrderBookPriceFormatterState,
  useSpotOrderBookSelection,
  type SpotMarket,
} from "@sigla/spot";

import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import {
  OrderBookGroupingSelector,
  OrderBookGroupingSheet,
  OrderBookStatePlaceholder,
  projectOrderBookGrouping,
} from "../../OrderBookGroupingSelector";
import { spotChartMarketView } from "../chartMarket";
import { CHART_ORDER_BOOK_DEPTH, ChartOrderBookView } from "../ChartOrderBookView";

export function SpotChartOrderBookTab({ market }: { readonly market: SpotMarket }) {
  const demand = useScreenDemand();
  const orderBook = useSpotOrderBook(market, demand);
  const { lastPx, direction } = useSpotLastPriceChange(market.wsCoin, demand);
  const priceFormatting = useSpotOrderBookPriceFormatterState(market, demand);
  const snapshot =
    isHlOrderBookRenderable(orderBook) && priceFormatting.isReferencePriceReady
      ? orderBook.snapshot
      : undefined;

  return (
    <ChartOrderBookView
      market={spotChartMarketView(market)}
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

/**
 * 档位聚合入口（挂底部 tab 行右端）。只在 Book tab 挂载：`useSpotOrderBook` 是 refcount retain，
 * 切走即释放订阅（与盘口面板同一状态面）。
 */
export function SpotChartOrderBookGroupingTrigger({ market }: { readonly market: SpotMarket }) {
  const orderBook = useSpotOrderBook(market, useScreenDemand());
  return (
    <OrderBookGroupingSelector
      state={orderBook}
      renderSheet={(onDone) => <SpotChartOrderBookGroupingSheet market={market} onDone={onDone} />}
    />
  );
}

function SpotChartOrderBookGroupingSheet({
  market,
  onDone,
}: {
  readonly market: SpotMarket;
  readonly onDone: () => void;
}) {
  return (
    <OrderBookGroupingSheet
      state={useSpotOrderBookSelection(market, projectOrderBookGrouping, useScreenDemand())}
      onDone={onDone}
    />
  );
}
