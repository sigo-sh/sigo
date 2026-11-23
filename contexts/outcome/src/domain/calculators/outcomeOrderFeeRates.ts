// Outcome 本单实际适用费率 —— **开仓（买入）结构性 0 费，仅平仓/结算（卖出）收费**，这是协议事实
// 不是某一订单类型的巧合：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees
// 「Outcome trading only charges fees when closing or settling, not when opening outcome positions.」
//
// 卖出费率档读 HL 现货费率（`userFees.spotTakerRate` / `spotMakerRate`）——outcome 官方站卖单费率显示
// 与 spot 基础档数值一致（taker 0.0700% / maker 0.0400%，SIGLA-1383 实测对照）；outcome 市场没有 TWAP
// 订单类型，卖出恒叠加 builder fee（builder 规则与现货同：
// https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes）。
// testnet 实测（SIGLA-1383，Sell 20 shares @0.67）：`fee:"0.01608" builderFee:"0.0067"`
// = 0.07% 协议 + 0.05% builder，合计 0.12%ntl，与此处公式一致。
//
// 全程 BigNumber；未到的档（undefined）原样缺席，不补 0。
import { BUILDER_FEE_RATE, safeBN } from "@sigla/shared-kernel";

export interface OutcomeOrderFeeRates {
  readonly takerRate?: string;
  readonly makerRate?: string;
}

export interface OutcomeFeeOrder {
  readonly side: "buy" | "sell";
}

/** HL 现货费率 → outcome 本单实际适用费率。 */
export function outcomeOrderFeeRates(
  userFees: OutcomeOrderFeeRates | undefined,
  order: OutcomeFeeOrder,
): OutcomeOrderFeeRates {
  if (order.side === "buy") return { takerRate: "0", makerRate: "0" };
  if (userFees === undefined) return {};
  const applied = (rate: string): string => safeBN(rate).plus(BUILDER_FEE_RATE).toFixed();
  return {
    ...(userFees.takerRate === undefined ? {} : { takerRate: applied(userFees.takerRate) }),
    ...(userFees.makerRate === undefined ? {} : { makerRate: applied(userFees.makerRate) }),
  };
}
