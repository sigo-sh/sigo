/**
 * prepareOpenOrderModify —— Open Order 改单（Edit Order）的纯计划器。
 *
 * 入参是 limit price / size 两格的编辑草稿（`edits`，缺省的格 = 不改、沿用原值），出参**一份**
 * HL `modify` order body 计划：两格同时改也只发一次 modify（它是撤旧挂新、换新 oid，拆两次
 * 发的话第二次拿的是已作废的旧 oid）。web 表格铅笔一次只给一格，mobile Edit Order 两格同给。
 * 覆盖普通 limit 单与触发单（Stop / Take 四类，SIGLA-195）：触发单改 `p`（limitPx）/ `s`，
 * `triggerPx` 一律原样回传——改触发价的入口归图表拖线 {@link ./chartOrderLineModify}。
 * 镜像其 ready/noop/blocked 形状，共享 {@link ./modifyOrderBody} 的 base 组装 / TIF 归一 /
 * 触发单 `t` 派生 / cloid 透传。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#modify-an-order
 *
 * 校验（PRD Q8a）：草稿经 `safeBN` 守 NaN/≤0；size 经 `roundSizeToLot` 防 sub-lot
 * 截断为 0（formatSize 对 0 抛 RangeError）。任一格非法即 blocked；两格归一化后都 == 原值 → noop。
 */
import type BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

import type { Order } from "../../../domain/entities/Order";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import {
  modifyOrderBase,
  normalizeTif,
  triggerModifyType,
  triggerTabFromOrderType,
  type ModifyOrder,
  type ModifyOrderBase,
} from "./modifyOrderBody";

export type OpenOrderModifyField = "price" | "size";

export type OpenOrderModifyPlan =
  | {
      readonly status: "ready";
      readonly oid: number;
      readonly order: ModifyOrder;
      /** 该格规整后是否与原值不同（摘要只给真的变了的格画 `原值 → 新值`）。 */
      readonly priceChanged: boolean;
      readonly sizeChanged: boolean;
      /** 将要提交那份 body 的 Order Value（`p × s`，USDC）；整仓 TP/SL / 触发市价单不可计算 ⇒ null。 */
      readonly notional: BigNumber | null;
    }
  | { readonly status: "noop" }
  | {
      readonly status: "blocked";
      readonly reason: "unsupportedOrderType" | "unsupportedTif" | "invalidInput";
    };

export interface PrepareOpenOrderModifyInput {
  readonly order: Order;
  readonly market: PerpMarket;
  /**
   * 各格编辑框原始文本；缺省的格 = 不改、沿用原值。本函数负责 safeBN / 归一化，
   * caller 不得预先当作 HL 价格/数量。
   */
  readonly edits: Readonly<Partial<Record<OpenOrderModifyField, string>>>;
}

/** 订单类型 → modify body 的 `t`；不支持的类型 / TIF 回 blocked 原因。 */
function resolveModifyType(
  order: Order,
  market: PerpMarket,
): ModifyOrder["t"] | "unsupportedOrderType" | "unsupportedTif" {
  if (order.isTrigger) {
    const tab = triggerTabFromOrderType(order.orderType);
    if (tab === null) return "unsupportedOrderType";
    // 触发单的 HL tif 是 null，不走 TIF 归一；triggerPx 原样回传。
    return triggerModifyType(tab, market.roundToValidTick(order.triggerPrice, order.side));
  }
  const tif = normalizeTif(order.tif);
  if (tif === null) return "unsupportedTif";
  return { limit: { tif } };
}

/**
 * 按判别式把 `t` 的联合落到具体 body 类型
 * （exactOptionalPropertyTypes 下直接展开联合的 `t` 会与可选 `c` 失配）。
 */
function toModifyOrder(body: ModifyOrderBase, t: ModifyOrder["t"]): ModifyOrder {
  return "limit" in t ? { ...body, t } : { ...body, t };
}

export function prepareOpenOrderModify(input: PrepareOpenOrderModifyInput): OpenOrderModifyPlan {
  const { order, market, edits } = input;

  // Chase 腿官方不提供 Modify（撤腿即终止会话）——UI 入口已隐藏，此处兜底（SIGLA-1316）。
  if (order.isChaseLeg) return { status: "blocked", reason: "unsupportedOrderType" };

  // Market 变体没有可改的限价（那格 HL 存的是滑点保护价，官方表内也无入口）——兜底拦下。
  if (edits.price !== undefined && order.isTrigger && !order.hasLimitPrice) {
    return { status: "blocked", reason: "unsupportedOrderType" };
  }
  // 整仓 TP/SL（HL 回 sz="0"）没有可改的数量，官方表内也无入口——兜底拦下，
  // 否则下面 noop 比较里的 `formatSize(0)` 会抛 RangeError（UI 侧入口已隐藏，此处是兜底）。
  if (edits.size !== undefined && order.size.isZero()) {
    return { status: "blocked", reason: "unsupportedOrderType" };
  }

  const t = resolveModifyType(order, market);
  if (typeof t === "string") return { status: "blocked", reason: t };

  const base = modifyOrderBase(market, order);
  // base.p 取 displayPrice，对触发单 = triggerPx；不改价时必须回填原 limitPx，
  // 否则会把滑点保护价改写成触发价（SIGLA-195 实测：triggerPx 1910 的 p 应是 1757.2）。
  // 编辑框裸文本要重新挂上链 ⇒ 按原单方向规整（ADR-0134 决策 1）；noop 比较两端同门同 side。
  const keptPrice = order.isTrigger
    ? market.roundToValidTick(order.limitPrice, order.side)
    : base.p;

  let nextPrice = keptPrice;
  if (edits.price !== undefined) {
    const nextBN = safeBN(edits.price);
    if (nextBN.isNaN() || nextBN.lte(0)) return { status: "blocked", reason: "invalidInput" };
    nextPrice = market.roundToValidTick(nextBN, order.side);
  }

  let nextSize = base.s;
  if (edits.size !== undefined) {
    const nextSizeBN = market.roundSizeToLot(edits.size);
    if (nextSizeBN.lte(0)) return { status: "blocked", reason: "invalidInput" };
    nextSize = market.formatSize(nextSizeBN);
  }

  const priceChanged =
    edits.price !== undefined &&
    nextPrice !== market.roundToValidTick(order.limitPrice, order.side);
  const sizeChanged = edits.size !== undefined && nextSize !== market.formatSize(order.size);
  if (!priceChanged && !sizeChanged) return { status: "noop" };

  return {
    status: "ready",
    oid: order.oid,
    order: toModifyOrder({ ...base, p: nextPrice, s: nextSize }, t),
    priceChanged,
    sizeChanged,
    // 与 `Order.orderValue` 同一可计算性判据：整仓 TP/SL（无固定数量）与触发市价单（`p` 是滑点
    // 保护价）的 Order Value 不可计算 ⇒ null，不得投影成数。
    notional: order.orderValue === undefined ? null : safeBN(nextPrice).times(nextSize),
  };
}
