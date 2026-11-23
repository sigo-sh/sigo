import { safeBN } from "@sigla/shared-kernel";

import { triggerDirectionValid } from "../../../domain/calculators/orderDraftSelectors";
import type { Order } from "../../../domain/entities/Order";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import {
  modifyOrderBase,
  normalizeTif,
  triggerModifyType,
  triggerTabFromOrderType,
  type ModifyOrder,
} from "./modifyOrderBody";

export type { ModifyLimitOrder, ModifyTriggerOrder, ModifyOrder } from "./modifyOrderBody";

export type ChartOrderLineModifyPlan =
  | { readonly status: "ready"; readonly oid: number; readonly order: ModifyOrder }
  | { readonly status: "noop" }
  | {
      readonly status: "blocked";
      readonly reason:
        "unsupportedTif" | "unsupportedOrderType" | "missingMarkPrice" | "immediateTriggerRisk";
    };

export interface PrepareChartOrderLineModifyInput {
  readonly order: Order;
  readonly market: PerpMarket;
  /** TradingView canvas raw price. Caller must not treat this as HL-formatted price. */
  readonly rawPrice: number;
  /** Latest mark snapshot at mouse release; required for trigger-order immediate-trigger guard. */
  readonly markPrice?: string;
}

export interface FindChartOrderLineModifyReplacementInput {
  readonly orders: ReadonlyArray<Order>;
  readonly original: Order;
  readonly market: PerpMarket;
  readonly targetPrice: string;
}

/**
 * HL modify 可能以新 oid 回流 replacement order；按改单保持不变的订单语义与目标价识别它。
 * 时间戳必须更新，避免把改单前就存在的同价同量挂单误当成 successor。
 */
export function findChartOrderLineModifyReplacement({
  orders,
  original,
  market,
  targetPrice,
}: FindChartOrderLineModifyReplacementInput): Order | undefined {
  return orders.find((candidate) => {
    if (candidate.oid === original.oid || candidate.timestamp <= original.timestamp) return false;
    if (candidate.coin !== original.coin || candidate.side !== original.side) return false;
    // targetPrice 由 original.side 规整而来，两端必须同 side 才可比（此时两者已相等）。
    if (market.roundToValidTick(candidate.displayPrice, original.side) !== targetPrice) {
      return false;
    }
    if (
      candidate.reduceOnly !== original.reduceOnly ||
      candidate.orderType !== original.orderType
    ) {
      return false;
    }
    if (candidate.tif !== original.tif || candidate.isPositionTpsl !== original.isPositionTpsl) {
      return false;
    }
    if (!candidate.size.eq(original.size) || candidate.cloid !== original.cloid) return false;
    if (candidate.isTrigger !== original.isTrigger) return false;
    return !original.isTrigger || candidate.limitPrice.eq(original.limitPrice);
  });
}

export function prepareChartOrderLineModify(
  input: PrepareChartOrderLineModifyInput,
): ChartOrderLineModifyPlan {
  const { order, market } = input;
  // Chase 腿官方不提供 Modify（撤腿即终止会话）——UI 入口已隐藏，此处兜底（SIGLA-1316）。
  if (order.isChaseLeg) return { status: "blocked", reason: "unsupportedOrderType" };
  // 拖线落点是 TradingView 的浮点裸价，要重新挂上链 ⇒ 按**原单方向**规整到合法 tick
  // （ADR-0134 决策 1）：买单不会被拖成更贵、卖单不会被拖成更便宜。
  const nextPrice = market.roundToValidTick(safeBN(input.rawPrice), order.side);
  const originalEffectivePrice = market.roundToValidTick(order.displayPrice, order.side);
  if (nextPrice === originalEffectivePrice) return { status: "noop" };

  const base = modifyOrderBase(market, order);

  if (!order.isTrigger) {
    const tif = normalizeTif(order.tif);
    if (tif === null) return { status: "blocked", reason: "unsupportedTif" };
    return {
      status: "ready",
      oid: order.oid,
      order: {
        ...base,
        p: nextPrice,
        t: { limit: { tif } },
      },
    };
  }

  const triggerTab = triggerTabFromOrderType(order.orderType);
  if (triggerTab === null) return { status: "blocked", reason: "unsupportedOrderType" };
  if (input.markPrice === undefined || safeBN(input.markPrice).lte(0)) {
    return { status: "blocked", reason: "missingMarkPrice" };
  }
  if (!triggerDirectionValid(triggerTab, order.side, nextPrice, input.markPrice)) {
    return { status: "blocked", reason: "immediateTriggerRisk" };
  }
  return {
    status: "ready",
    oid: order.oid,
    order: {
      ...base,
      // base.p 取 displayPrice（触发单 = triggerPx）；这条路径改的是触发价，
      // `p` 必须回填原 limitPx（Market 变体那是滑点保护价），否则把滑点价改写成触发价。
      p: market.roundToValidTick(order.limitPrice, order.side),
      t: triggerModifyType(triggerTab, nextPrice),
    },
  };
}
