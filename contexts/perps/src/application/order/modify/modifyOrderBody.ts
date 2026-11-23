/**
 * modifyOrderBody —— HL `modify` action 的 order body 共享组装底座。
 *
 * 图表拖线改单（{@link ./chartOrderLineModify}）与 Open Orders 表格 inline 改单
 * （{@link ./prepareOpenOrderModify}）两条 caller 复用同一份 base 组装 / TIF 归一 / cloid 透传，
 * 保证两路提交的 order body 形状一致（HL `{ a,b,p,s,r,t,c? }`）。
 *
 * 注意：这里的 `a` 是 **asset index**（市场索引）；HL `modify` action 顶层另有一个
 * always_place 的 `a:true`，落在 `repo.modifyOrder` 唯一提交点（见 ADR-0040），不在 body 内。
 */
import type { Cloid } from "@sigla/shared-kernel";

import type { TriggerSpec } from "../../../domain/calculators/orderDraftSelectors";
import type { OpenOrderTimeInForce } from "../../../domain/entities/AccountDto";
import type { Order } from "../../../domain/entities/Order";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { OrderTypeTab } from "../../../domain/value-objects/orderDraftTypes";

export type ModifyLimitTif = "Gtc" | "Ioc" | "Alo" | "FrontendMarket";

export interface ModifyOrderBase {
  readonly a: number;
  readonly b: boolean;
  readonly p: string;
  readonly s: string;
  readonly r: boolean;
  readonly c?: Cloid;
}

export interface ModifyLimitOrder extends ModifyOrderBase {
  readonly t: { readonly limit: { readonly tif: ModifyLimitTif } };
}

export interface ModifyTriggerOrder extends ModifyOrderBase {
  readonly t: {
    readonly trigger: {
      readonly isMarket: boolean;
      readonly triggerPx: string;
      readonly tpsl: TriggerSpec["tpsl"];
    };
  };
}

export type ModifyOrder = ModifyLimitOrder | ModifyTriggerOrder;

/** HL orderType 文案 → 下单区触发单 tab；非触发单 / 未知类型回 null。 */
export function triggerTabFromOrderType(orderType: string): OrderTypeTab | null {
  switch (orderType) {
    case "Stop Limit":
      return "stopLimit";
    case "Stop Market":
      return "stopMarket";
    case "Take Profit Limit":
      return "takeLimit";
    case "Take Profit Market":
      return "takeMarket";
    default:
      return null;
  }
}

/**
 * 触发单 modify 的 `t.trigger`（`isMarket` / `tpsl` 全由 tab 派生，triggerPx 由 caller 定）。
 * 触发单的 HL `tif` 是 null，走不了 limit 分支——两条 caller（图表拖线 / 表格 inline）共用这一份。
 */
export function triggerModifyType(tab: OrderTypeTab, triggerPx: string): ModifyTriggerOrder["t"] {
  return {
    trigger: {
      isMarket: tab.endsWith("Market"),
      triggerPx,
      tpsl: tab.startsWith("take") ? "tp" : "sl",
    },
  };
}

/** HL 原始 TIF → modify body 支持的 limit TIF；触发单 / 不支持的 TIF 回 null。 */
export function normalizeTif(tif: OpenOrderTimeInForce): ModifyLimitTif | null {
  if (tif === "Gtc" || tif === "Ioc" || tif === "Alo" || tif === "FrontendMarket") return tif;
  return null;
}

/** 原单若带 cloid，改单 body 透传保持身份；否则不带该字段。 */
export function withCloid(order: Order): { readonly c: Cloid } | Record<string, never> {
  return order.cloid !== undefined ? { c: order.cloid } : {};
}

/** 剩余量格式化（整仓 TP/SL 触发单 HL 回 sz="0"，formatSize 对 0 抛错 → 直接给 "0"）。 */
export function formatRemainingSize(market: PerpMarket, order: Order): string {
  return order.size.isZero() ? "0" : market.formatSize(order.size);
}

/**
 * modify body 的不可变部分（asset index / 方向 / 剩余 size / reduceOnly / cloid）。
 * caller 在其上叠加 `p` 与 `t`（并按需覆盖 `s`，如 size 改单）后即得完整 order body。
 *
 * `p` 会重新挂上链 ⇒ 走「协议量化」门，side 取**原单自己的方向**（ADR-0134 决策 1）。
 * 原单价来自 HL，本就是合法 tick，规整对它是恒等变换。
 */
export function modifyOrderBase(market: PerpMarket, order: Order): ModifyOrderBase {
  return {
    a: market.assetIndex,
    b: order.isBuy,
    s: formatRemainingSize(market, order),
    r: order.reduceOnly,
    p: market.roundToValidTick(order.displayPrice, order.side),
    ...withCloid(order),
  };
}
