import type { SpotMarket, SpotOpenOrder } from "@sigla/spot";
import type { ChartOrderLine } from "@sigla/widgets/tradingview";

import { projectChartOrderLines } from "../chartOrderLines";

/** Spot 限价挂单适配；触发单和拖线改单不在 spot 图表能力内。 */
export function toSpotChartOrderLines(
  orders: readonly SpotOpenOrder[],
  market: SpotMarket,
  referencePrice: string | null | undefined,
  canCancel: (oid: number) => boolean,
): ChartOrderLine[] {
  return projectChartOrderLines(
    orders
      .filter((order) => order.coin === market.hlCoin)
      .map((order) => ({
        oid: order.oid,
        isBuy: order.isBuy,
        price: order.limitPrice,
        size: order.size,
        label: `${order.orderType} ${market.formatOfficialPriceFormattedForDisplay(order.limitPrice, referencePrice)} N/A`,
        editable: false,
        cancellable: canCancel(order.oid),
      })),
    market,
  );
}
