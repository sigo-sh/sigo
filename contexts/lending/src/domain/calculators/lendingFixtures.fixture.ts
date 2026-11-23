import { LendingAccountState, LendingReserve } from "../LendingModels";

export function reserveOf(token: number, ltv: string, oraclePx: string): LendingReserve {
  return new LendingReserve({
    token,
    supplyYearlyRate: "0",
    borrowYearlyRate: "0",
    oraclePx,
    ltv,
    totalSupplied: "0",
    totalBorrowed: "0",
  });
}

export function accountOf(
  positions: ReadonlyArray<{
    readonly token: number;
    readonly supply?: string;
    readonly borrow?: string;
    readonly supplyBasis?: string;
    readonly borrowBasis?: string;
  }>,
  healthFactor?: string | null,
): LendingAccountState {
  return new LendingAccountState(
    positions.map((position) => ({
      token: position.token,
      supplyBasis: position.supplyBasis ?? position.supply ?? "0",
      supplyValue: position.supply ?? "0",
      borrowBasis: position.borrowBasis ?? position.borrow ?? "0",
      borrowValue: position.borrow ?? "0",
    })),
    healthFactor,
  );
}
