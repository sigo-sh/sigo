import BigNumber from "bignumber.js";

/** 单 token 非 Portfolio Margin Repay 的额度输入：协议借款值、该 token Spot available、token 精度。 */
export interface RepayCapacity {
  readonly borrowed: BigNumber;
  readonly spotAvailable: BigNumber;
  readonly weiDecimals: number;
}

/**
 * Repay MAX（展示与手输上限）：`min(borrowed + 10^-weiDecimals, Spot available)`（官方 bundle）。
 * 多加一个最小精度单位抵消借款值在两次读之间累计的利息尘埃，再以 Spot available 封顶——还款从 Spot 扣。
 * 点 MAX 的提交恒发协议 `amount: null`（见 `resolveRepayIntent`），此值只管展示与校验。
 */
export function calculateMaxRepay(capacity: RepayCapacity): BigNumber {
  if (!capacity.borrowed.isGreaterThan(0)) return new BigNumber(0);
  const dust = new BigNumber(1).shiftedBy(-capacity.weiDecimals);
  const spot = BigNumber.maximum(0, capacity.spotAvailable).decimalPlaces(
    capacity.weiDecimals,
    BigNumber.ROUND_DOWN,
  );
  return BigNumber.minimum(capacity.borrowed.plus(dust), spot);
}
