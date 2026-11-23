/**
 * 持仓 TP/SL 展示与替换选择器。
 *
 * openOrders 是 HL `frontendOpenOrders` 投影。HL 会把 fixed-size TP/SL 返回为
 * `isPositionTpsl=false`，所以展示摘要不能把该字段当硬边界；持仓区摘要对齐 Hyper，
 * 展示当前 coin 的 reduce-only TP/SL trigger。size=0 视为整仓，size>0 视为固定数量。
 */
import type { Order } from "../../domain/entities/Order";
import type { PerpMarket } from "../../domain/entities/PerpMarket";
import type { CancelSpec } from "../order/modify/openOrdersSelectors";
import type {
  PositionTpslDraft,
  PositionTpslLegDraft,
  PositionTpslOrderType,
} from "./PositionTpsl";

export interface PositionTpslFixedOrderSummary {
  readonly oid: number;
  readonly kind: "tp" | "sl";
  readonly orderType: PositionTpslOrderType;
  readonly triggerPrice: string;
  readonly limitPrice: string | undefined;
  readonly size: string;
}

export interface PositionTpslSummary {
  readonly wholeTp: string | undefined;
  readonly wholeSl: string | undefined;
  readonly fixedTpCount: number;
  readonly fixedSlCount: number;
  readonly fixedOrders: ReadonlyArray<PositionTpslFixedOrderSummary>;
}

export function isPositionTpslOrder(order: Order): boolean {
  return order.isPositionTpslOrder;
}

function isPositionTpslDisplayOrder(order: Order, coin: string): boolean {
  return order.coin === coin && isPositionTpslOrder(order);
}

function tpslKind(order: Order): "tp" | "sl" {
  return order.orderType.includes("Take Profit") ? "tp" : "sl";
}

function positionTpslOrderType(order: Order): PositionTpslOrderType {
  return order.orderType.includes("Market") ? "market" : "limit";
}

function emptyLeg(): PositionTpslLegDraft {
  return { enabled: false, orderType: "market", triggerPrice: "", limitPrice: "" };
}

function emptyDraft(): PositionTpslDraft {
  return { mode: "entire", fixedSize: "", tp: emptyLeg(), sl: emptyLeg() };
}

function draftLegFromOrder(order: Order): PositionTpslLegDraft {
  const orderType = positionTpslOrderType(order);
  return {
    enabled: true,
    orderType,
    triggerPrice: order.triggerPrice.toFixed(),
    limitPrice: orderType === "limit" ? order.limitPrice.toFixed() : "",
  };
}

export function getPositionTpslSummary(
  orders: ReadonlyArray<Order>,
  coin: string,
  market: PerpMarket,
): PositionTpslSummary {
  let wholeTp: string | undefined;
  let wholeSl: string | undefined;
  let fixedTpCount = 0;
  let fixedSlCount = 0;
  const fixedOrders: PositionTpslFixedOrderSummary[] = [];

  for (const order of orders) {
    if (!isPositionTpslDisplayOrder(order, coin)) continue;
    const kind = tpslKind(order);
    if (order.size.isZero()) {
      const price = market.formatOfficialPriceFormattedForDisplay(
        order.triggerPrice,
        order.triggerPrice,
      );
      if (kind === "tp" && wholeTp === undefined) wholeTp = price;
      if (kind === "sl" && wholeSl === undefined) wholeSl = price;
      continue;
    }
    if (kind === "tp") fixedTpCount += 1;
    else fixedSlCount += 1;
    const orderType = positionTpslOrderType(order);
    fixedOrders.push({
      oid: order.oid,
      kind,
      orderType,
      triggerPrice: market.formatOfficialPriceFormattedForDisplay(
        order.triggerPrice,
        order.triggerPrice,
      ),
      limitPrice:
        orderType === "limit"
          ? market.formatOfficialPriceFormattedForDisplay(order.limitPrice, order.limitPrice)
          : undefined,
      size: `${market.formatSizeFormatted(order.size)} ${market.coin}`,
    });
  }

  return { wholeTp, wholeSl, fixedTpCount, fixedSlCount, fixedOrders };
}

export function toWholePositionTpslCancelSpecs(
  orders: ReadonlyArray<Order>,
  market: PerpMarket,
): ReadonlyArray<CancelSpec> {
  return orders.flatMap((order) => {
    if (!isPositionTpslDisplayOrder(order, market.coin) || !order.size.isZero()) return [];
    return [{ market, oid: order.oid }];
  });
}

export function toFixedPositionTpslCancelSpecs(
  orders: ReadonlyArray<Order>,
  market: PerpMarket,
): ReadonlyArray<CancelSpec> {
  return orders.flatMap((order) => {
    if (!isPositionTpslDisplayOrder(order, market.coin) || order.size.isZero()) return [];
    return [{ market, oid: order.oid }];
  });
}

export function wholePositionTpslDraftFromOrders(
  orders: ReadonlyArray<Order>,
  coin: string,
): PositionTpslDraft {
  let draft = emptyDraft();

  for (const order of orders) {
    if (!isPositionTpslDisplayOrder(order, coin) || !order.size.isZero()) continue;
    const kind = tpslKind(order);
    if (kind === "tp" && !draft.tp.enabled) {
      draft = { ...draft, tp: draftLegFromOrder(order) };
    }
    if (kind === "sl" && !draft.sl.enabled) {
      draft = { ...draft, sl: draftLegFromOrder(order) };
    }
  }

  return draft;
}
