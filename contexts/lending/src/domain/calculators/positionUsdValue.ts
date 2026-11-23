import type BigNumber from "bignumber.js";

import type { LendingAccountPosition, LendingReserve } from "../LendingModels";

/** 单资产持仓的 USD 值（以该 reserve `oraclePx` 计价）。 */
export interface PositionUsdValue {
  readonly supplied: BigNumber;
  readonly borrowed: BigNumber;
}

/** supply / borrow 两侧各 = 数量 × oracle 价；行级 USD 副行与 `lendingTotals` 汇总共用这一处公式。 */
export function calculatePositionUsdValue(
  position: LendingAccountPosition,
  reserve: LendingReserve,
): PositionUsdValue {
  return {
    supplied: position.supplyValue.times(reserve.oraclePrice),
    borrowed: position.borrowValue.times(reserve.oraclePrice),
  };
}
