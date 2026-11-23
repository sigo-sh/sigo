import type BigNumber from "bignumber.js";

import type { LendingAccountState, LendingReserve } from "../LendingModels";
import { calculateHealthFactorPercent } from "./healthFactor";
import { calculateLendingUsdTotals } from "./lendingTotals";

export interface LendingSummary {
  readonly totalSuppliedUsdc: BigNumber | undefined;
  readonly totalBorrowedUsdc: BigNumber | undefined;
  readonly healthFactorPercent: BigNumber | undefined;
}

const UNKNOWN_SUMMARY: LendingSummary = {
  totalSuppliedUsdc: undefined,
  totalBorrowedUsdc: undefined,
  healthFactorPercent: undefined,
};

export function calculateLendingSummary(
  account: LendingAccountState | undefined,
  reserves: ReadonlyArray<LendingReserve> | undefined,
): LendingSummary {
  if (account === undefined || reserves === undefined) return UNKNOWN_SUMMARY;
  const totals = calculateLendingUsdTotals(account, reserves);
  if (totals === undefined) return UNKNOWN_SUMMARY;
  return {
    totalSuppliedUsdc: totals.supplied,
    totalBorrowedUsdc: totals.borrowed,
    healthFactorPercent: calculateHealthFactorPercent({
      healthFactor: account.healthFactor,
      borrowedUsd: totals.borrowed,
    }),
  };
}
