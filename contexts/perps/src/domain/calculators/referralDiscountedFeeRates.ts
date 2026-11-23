/**
 * referralDiscountedFeeRates —— HL `userFees` 原始费率 → 叠加 referral 折扣后的实际生效费率（纯函数）。
 *
 * `userCrossRate` / `userAddRate`（及 spot 同名字段）已含 staking 折扣、**不含** referral 折扣；
 * referral 折扣由 `activeReferralDiscount` 单独给出（未绑码 / 超 $25M 量为 0）。官方公式：
 * taker 恒乘 `(1 - activeReferralDiscount)`；maker 仅在正费率时乘，返佣（≤ 0）不打折。
 * 依据：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees（`feeRates` 参考实现）、
 * https://hyperliquid.gitbook.io/hyperliquid-docs/referrals（4% 折扣，限前 $25M 量）。
 *
 * 全程 BigNumber（费率是金融比率，不豁免）。
 */
import { safeBN } from "@sigla/shared-kernel/server";

export interface FeeRatePair {
  readonly takerRate: string;
  readonly makerRate: string;
}

export function referralDiscountedFeeRates(
  rates: FeeRatePair,
  activeReferralDiscount: string,
): FeeRatePair {
  const keep = safeBN(1).minus(safeBN(activeReferralDiscount));
  const maker = safeBN(rates.makerRate);
  return {
    takerRate: safeBN(rates.takerRate).times(keep).toFixed(),
    makerRate: maker.gt(0) ? maker.times(keep).toFixed() : rates.makerRate,
  };
}
