import BigNumber from "bignumber.js";

import { BUILDER_FEE_RATE, formatHlPrice } from "@sigla/shared-kernel/server";

// 账本层成交规则（spec §3，BigNumber 全程）：市价单按下一根开盘价加滑点成交，价格按 HL 价格规则向对用户不利的方向取整；
// 手续费 = 名义价值 × HL 费率（默认基础档 taker）+ 名义价值 × Sigla builder fee，两项分开记。

export type FillSide = "buy" | "sell";

/** 整数位已有 5 位：5 位有效数字落在个位或更高，而整数价恒合法，所以取整到个位就是最细的合法价。 */
const INTEGER_TICK_FROM = new BigNumber(10_000);

/**
 * 按 HL 价格规则取到**最近的**合法价（5 位有效数字、≤ 6 − szDecimals 位小数；整数价恒合法），方向对用户不利：
 * 买价向上、卖价向下（回测结果偏保守）。https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size
 *
 * ≥ 10000 的价直接取整到个位：kernel `formatHlPrice` 对带小数的大价先按 5 位有效数字截（101896.03 → 101890），
 * 比 HL 允许的粗；整数位不足 5 位时两者一致，交给 kernel。
 */
export function roundPriceAgainstUser(
  price: BigNumber,
  szDecimals: number,
  side: FillSide,
): BigNumber {
  const mode = side === "buy" ? BigNumber.ROUND_CEIL : BigNumber.ROUND_FLOOR;
  if (price.abs().gte(INTEGER_TICK_FROM)) return price.decimalPlaces(0, mode);
  return new BigNumber(formatHlPrice(price, szDecimals, "perp", mode));
}

/** 市价成交价：参考价 × (1 ± 滑点)，买单上浮、卖单下调，再按 HL 规则取整。`slippage` 是比例（5 bps = 0.0005）。 */
export function marketFillPrice(
  reference: BigNumber,
  slippage: BigNumber,
  side: FillSide,
  szDecimals: number,
): BigNumber {
  const adjusted = reference.times(
    side === "buy" ? slippage.plus(1) : new BigNumber(1).minus(slippage),
  );
  return roundPriceAgainstUser(adjusted, szDecimals, side);
}

export interface FillFees {
  readonly hl: BigNumber;
  readonly builder: BigNumber;
}

/**
 * 一笔成交的手续费。HL 费率见 https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees（Tier 0 perp taker 0.045%）；
 * builder fee 是 Sigla 锁定的 5 bp（kernel `BUILDER_FEE_RATE`，https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes）。
 */
export function fillFees(notional: BigNumber, hlFeeRate: BigNumber): FillFees {
  return { hl: notional.times(hlFeeRate), builder: notional.times(BUILDER_FEE_RATE) };
}
