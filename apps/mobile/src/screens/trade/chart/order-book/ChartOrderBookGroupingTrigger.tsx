// 盘口档位聚合入口（mobile-chart）—— 对照 mockup screen-chart.jsx：这枚 chip 挂在**底部 tab 行右端**、
// 与三个 tab 同行，不在盘口表头行。理由是它管的是整个 Order book tab，而非 Price/Quantity 两列表头。
// 只在 Book tab 挂载：`usePerpsOrderBook` 是 refcount retain，切走即释放订阅（与盘口面板同一状态面）。
import { usePerpsOrderBook, type PerpMarket } from "@sigla/perps";

import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { OrderBookGroupingSelector } from "../../OrderBookGroupingSelector";

export function ChartOrderBookGroupingTrigger({ market }: { market: PerpMarket }) {
  const orderBook = usePerpsOrderBook(market, useScreenDemand());
  return <OrderBookGroupingSelector market={market} state={orderBook} />;
}
