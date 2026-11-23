import BigNumber from "bignumber.js";

import type { LendingAccountState, LendingReserve } from "../LendingModels";
import { calculateLendingUsdTotals } from "./lendingTotals";
import { liquidationThresholdFactor } from "./liquidationThreshold";

/** `none` = 该抵押在其他价格不变时不可能触发清算（不是 unknown；unknown 用 `undefined` 表达）。 */
export type LiquidationPrice =
  { readonly kind: "price"; readonly value: BigNumber } | { readonly kind: "none" };

const NONE: LiquidationPrice = { kind: "none" };

function finalize(price: BigNumber, oraclePrice: BigNumber): LiquidationPrice {
  return price.isFinite() && price.isGreaterThan(0) && price.isLessThanOrEqualTo(oraclePrice)
    ? { kind: "price", value: price }
    : NONE;
}

/**
 * 非 Portfolio Margin 的单抵押清算价，逐行移植官方 bundle `we`：
 * 令该 token 价格为 P，其余不变，解 `Σ borrow·px = Σ supply·px·Z(ltv)` 得 P。
 * 账户未知或非零持仓缺 reserve ⇒ unknown（`undefined`）。
 */
export function calculateLiquidationPrice(input: {
  readonly token: number;
  readonly account: LendingAccountState | undefined;
  readonly reserves: ReadonlyArray<LendingReserve>;
}): LiquidationPrice | undefined {
  const { account, reserves } = input;
  if (account === undefined) return undefined;
  const reserve = reserves.find((candidate) => candidate.token === input.token);
  if (reserve === undefined) return undefined;
  const totals = calculateLendingUsdTotals(account, reserves);
  if (totals === undefined) return undefined;

  const position = account.positionFor(input.token);
  if (!position.hasSupply()) return NONE;
  const factor = liquidationThresholdFactor(reserve.ltv);
  if (!factor.isGreaterThan(0)) return NONE;
  const otherBorrowedUsd = totals.borrowed.minus(position.borrowValue.times(reserve.oraclePrice));
  const otherCollateralUsd = totals.liquidationCollateral.minus(
    position.supplyValue.times(reserve.oraclePrice).times(factor),
  );
  const netCollateralPerPrice = position.supplyValue.times(factor).minus(position.borrowValue);
  if (!netCollateralPerPrice.isGreaterThan(0)) return NONE;
  return finalize(
    otherBorrowedUsd.minus(otherCollateralUsd).div(netCollateralPerPrice),
    reserve.oraclePrice,
  );
}

/**
 * Portfolio Margin 的单抵押清算价，移植官方 bundle `Te`：
 * `oraclePx × (1 − availableAfterMaintenance / spotTotal)`。
 * Quote Reserve 或无 spot 持仓 ⇒ none；缺 `availableAfterMaintenance` ⇒ unknown
 * （官方记日志后显示 none，我们不伪造）。
 */
export function calculatePortfolioMarginLiquidationPrice(input: {
  readonly reserve: LendingReserve;
  readonly spotTotal: BigNumber;
  readonly availableAfterMaintenance: BigNumber | undefined;
}): LiquidationPrice | undefined {
  const { reserve, spotTotal, availableAfterMaintenance } = input;
  if (!liquidationThresholdFactor(reserve.ltv).isGreaterThan(0) || !spotTotal.isGreaterThan(0)) {
    return NONE;
  }
  if (availableAfterMaintenance === undefined) return undefined;
  return finalize(
    reserve.oraclePrice.times(new BigNumber(1).minus(availableAfterMaintenance.div(spotTotal))),
    reserve.oraclePrice,
  );
}
