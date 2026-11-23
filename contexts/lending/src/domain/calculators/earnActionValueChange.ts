import type BigNumber from "bignumber.js";

import type { EarnAction } from "../EarnAction";

/**
 * Account Value Change：Supply / Repay 资金离开 Trading Account 为 −amount，Borrow / Withdraw 为 +amount；
 * `interestAmount` 不计入（官方 bundle 同口径）。
 */
export function calculateEarnActionValueChange(action: EarnAction): BigNumber {
  return action.isIntoEarn ? action.amount.negated() : action.amount;
}
