/**
 * orderFeeRates —— 本单**实际适用**的费率 = HL 用户费率 + 本 builder 的 builder fee（纯函数）。
 *
 * `UserFees` 的 taker / maker 只含交易所费率（已叠加 referral 折扣）；经 builder code 下的单另收
 * `BUILDER_FEE_RATE`（kernel），perps maker / taker 两边都收。只展示 HL 费率会把用户实付少报一半以上。
 * 依据：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes
 * （「`f` is the builder fee to charge in tenths of basis points」，perps 双边收取）。
 * testnet 成交实测（2026-09-28）：taker `fee / ntl` = 0.095%、maker 0.065%，`builderFee / ntl` 恒 0.05%。
 *
 * 不带 builder 的只有 `twapOrder` / `trailingStop` 两个 action——协议层没有 builder 字段
 * （见 `PerpsOrderSubmissionWriter`），这两类单按 HL 费率原样返回。其余 tab / 意图都走 `order` action。
 *
 * 全程 BigNumber（费率是金融比率，不豁免）。
 */
import { BUILDER_FEE_RATE, safeBN } from "@sigla/shared-kernel";

import type { OrderTypeTab } from "../value-objects/orderDraftTypes";
import type { OrderDraftVars } from "../value-objects/orderIntent";
import type { OrderConfirmationFeeRates } from "./orderConfirmationSummary";

/** 下单区 tab 或已坍缩的写侧意图——两者在 `twap` / `trailingStop` 上同名。 */
export type OrderFeeKind = OrderTypeTab | OrderDraftVars["kind"];

/** 该类订单的 action 是否带 builder 字段（= 是否另收 builder fee）。 */
export function carriesBuilderFee(kind: OrderFeeKind): boolean {
  return kind !== "twap" && kind !== "trailingStop";
}

/** HL 用户费率 → 本单实际适用费率（带 builder 的单两档各加 builder fee）。 */
export function orderFeeRates(
  userFees: OrderConfirmationFeeRates,
  kind: OrderFeeKind,
): OrderConfirmationFeeRates {
  if (!carriesBuilderFee(kind)) {
    return { takerRate: userFees.takerRate, makerRate: userFees.makerRate };
  }
  return {
    takerRate: safeBN(userFees.takerRate).plus(BUILDER_FEE_RATE).toFixed(),
    makerRate: safeBN(userFees.makerRate).plus(BUILDER_FEE_RATE).toFixed(),
  };
}
