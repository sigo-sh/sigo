import type BigNumber from "bignumber.js";

import type { ChartOrderLine } from "@sigla/widgets/tradingview";

interface ChartOrderLineFormatter {
  formatOfficialPrice(value: BigNumber): string;
  formatSizeForDisplay(value: BigNumber): string;
}

export interface ChartOrderLineProjection {
  readonly oid: number;
  readonly isBuy: boolean;
  readonly price: BigNumber;
  readonly size: BigNumber;
  readonly label: string;
  readonly editable: boolean;
  readonly cancellable: boolean;
}

/** 各 kind 适配当前市场的读模型；价格/数量格式与买卖配色共用此投影。 */
export function projectChartOrderLines(
  orders: readonly ChartOrderLineProjection[],
  market: ChartOrderLineFormatter,
): ChartOrderLine[] {
  return orders.map((order) => ({
    id: String(order.oid),
    price: market.formatOfficialPrice(order.price),
    qty: order.size.isZero() ? "" : market.formatSizeForDisplay(order.size),
    label: order.label,
    tone: order.isBuy ? "buy" : "sell",
    editable: order.editable,
    cancellable: order.cancellable,
  }));
}
