import BigNumber from "bignumber.js";

import type { LendingAccountPosition, LendingReserve } from "../LendingModels";
import type { LendingUsdTotals } from "./lendingTotals";

/**
 * Available To Borrow（USD）= max(0, Σ supply × px × ltv − Σ borrow × px)。
 * 客户端派生，不是协议字段；对应官方 bundle `TY(weightedTotalSupplied, totalBorrowed)`。
 */
export function calculateAvailableToBorrow(totals: LendingUsdTotals): BigNumber {
  return BigNumber.maximum(0, totals.borrowCapacity.minus(totals.borrowed));
}

/** 某 Quote Reserve 的 Max Borrow（token 数量）= Available To Borrow ÷ oraclePx；无价 ⇒ unknown。 */
export function calculateMaxBorrow(
  availableToBorrow: BigNumber,
  reserve: LendingReserve,
): BigNumber | undefined {
  if (!reserve.oraclePrice.isGreaterThan(0)) return undefined;
  return availableToBorrow.div(reserve.oraclePrice);
}

/**
 * Available To Withdraw：Quote Reserve 全额 `supply.value`；Collateral Reserve 取
 * `min(supply.value, Available To Borrow ÷ (oraclePx × ltv))`——被借款锁住的抵押不可取。
 * 对应官方 bundle `Se(supply, availableToBorrow)`。
 */
export function calculateAvailableToWithdraw(input: {
  readonly position: LendingAccountPosition;
  readonly reserve: LendingReserve;
  readonly availableToBorrow: BigNumber;
}): BigNumber {
  const { position, reserve } = input;
  if (reserve.role === "quote") return position.supplyValue;
  const collateralUsdPerToken = reserve.oraclePrice.times(reserve.ltv);
  if (!collateralUsdPerToken.isGreaterThan(0)) return position.supplyValue;
  return BigNumber.minimum(
    position.supplyValue,
    input.availableToBorrow.div(collateralUsdPerToken),
  );
}
