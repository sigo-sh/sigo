import BigNumber from "bignumber.js";

import type { LendingAccountState, LendingReserve } from "../LendingModels";
import { liquidationThresholdFactor } from "./liquidationThreshold";
import { calculatePositionUsdValue } from "./positionUsdValue";

/** 账户在 Borrow/Lend 里的 USD 口径汇总（以各 reserve `oraclePx` 计价）。 */
export interface LendingUsdTotals {
  readonly supplied: BigNumber;
  /** Σ supply.value × oraclePx × ltv：抵押给出的借款额度，Quote Reserve 的 ltv = 0 不贡献。 */
  readonly borrowCapacity: BigNumber;
  readonly borrowed: BigNumber;
  /** Σ supply.value × oraclePx × Z(ltv)：清算口径抵押（Liquidation Price 用）。 */
  readonly liquidationCollateral: BigNumber;
}

/**
 * 逐持仓按 reserve oracle 价汇总；非零持仓找不到 reserve 是数据不完整 ⇒ unknown，不当零。
 * 官方 bundle 对缺 reserve 的 token 用 `oraclePx ?? 1` 兜底，我们 fail closed。
 */
export function calculateLendingUsdTotals(
  account: LendingAccountState,
  reserves: ReadonlyArray<LendingReserve>,
): LendingUsdTotals | undefined {
  const reserveByToken = new Map(reserves.map((reserve) => [reserve.token, reserve]));
  let supplied = new BigNumber(0);
  let borrowCapacity = new BigNumber(0);
  let borrowed = new BigNumber(0);
  let liquidationCollateral = new BigNumber(0);
  for (const position of account.allPositions()) {
    const reserve = reserveByToken.get(position.token);
    if (reserve === undefined) {
      if (!position.supplyValue.isZero() || !position.borrowValue.isZero()) return undefined;
      continue;
    }
    const { supplied: suppliedUsd, borrowed: borrowedUsd } = calculatePositionUsdValue(
      position,
      reserve,
    );
    supplied = supplied.plus(suppliedUsd);
    borrowCapacity = borrowCapacity.plus(suppliedUsd.times(reserve.ltv));
    borrowed = borrowed.plus(borrowedUsd);
    liquidationCollateral = liquidationCollateral.plus(
      suppliedUsd.times(liquidationThresholdFactor(reserve.ltv)),
    );
  }
  return { supplied, borrowCapacity, borrowed, liquidationCollateral };
}
