// 现货本单实际适用费率 —— HL 现货费率 + builder fee，**只对卖出一侧叠加**。
//
// HL 规则：builder fee 在 perps 双边收，现货不收买入一侧
// （https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes）。
// testnet 成交实测（2026-09-28，PURR/USDC taker）：买入 fee/ntl = 0.07%，回执无 `builderFee` 字段；
// 卖出 fee/ntl = 0.12%，其中 `builderFee`/ntl = 0.05%。
// TWAP 走 `twapOrder`，协议层无 builder 字段 ⇒ 两侧都按 HL 原值。
//
// 全程 BigNumber；未到的档（undefined）原样缺席，不补 0。
import { BUILDER_FEE_RATE, safeBN } from "@sigla/shared-kernel";

import type { SpotOrderConfirmationFeeRates } from "./spotOrderFee";

export interface SpotFeeOrder {
  readonly side: "buy" | "sell";
  /** 订单类型（`limit` / `market` / `chase` / `scale` / `twap`）。 */
  readonly kind: string;
}

/** 只有非 TWAP 的卖单另收 builder fee。 */
function chargesBuilderFee(order: SpotFeeOrder): boolean {
  return order.side === "sell" && order.kind !== "twap";
}

/** HL 现货费率 → 本单实际适用费率。 */
export function spotOrderFeeRates(
  userFees: SpotOrderConfirmationFeeRates,
  order: SpotFeeOrder,
): SpotOrderConfirmationFeeRates {
  const applied = (rate: string): string =>
    chargesBuilderFee(order) ? safeBN(rate).plus(BUILDER_FEE_RATE).toFixed() : rate;
  return {
    ...(userFees.takerRate === undefined ? {} : { takerRate: applied(userFees.takerRate) }),
    ...(userFees.makerRate === undefined ? {} : { makerRate: applied(userFees.makerRate) }),
  };
}
