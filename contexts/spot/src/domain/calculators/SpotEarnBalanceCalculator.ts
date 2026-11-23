import BigNumber from "bignumber.js";

export interface SpotEarnSupplyFields {
  readonly token: number;
  readonly supplyValue: string;
}

export interface SpotEarnAccountStateFields {
  readonly supplies: ReadonlyArray<SpotEarnSupplyFields>;
}

export interface SpotEarnBorrowFields {
  readonly token: number;
  readonly value: string;
}

export interface SpotEarnSummaryAccountStateFields extends SpotEarnAccountStateFields {
  readonly borrows: ReadonlyArray<SpotEarnBorrowFields>;
  readonly healthFactor: string | null;
}

export interface SpotEarnReserveFields {
  readonly token: number;
  readonly oraclePx: string;
}

export interface SpotEarnSummary {
  readonly totalSuppliedUsdc: BigNumber | undefined;
  readonly totalBorrowedUsdc: BigNumber | undefined;
  readonly healthFactorPercent: BigNumber | undefined;
}

const MAX_HEALTH_FACTOR_PERCENT = new BigNumber(1_000);

function parseNonNegative(value: string): BigNumber | undefined {
  const parsed = new BigNumber(value);
  return parsed.isFinite() && parsed.isGreaterThanOrEqualTo(0) ? parsed : undefined;
}

/**
 * Earn Balance = Σ(supply.value × reserve.oraclePx)，按 token ID 关联。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-borrow-lend-user-state
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-all-borrow-lend-reserve-states
 */
export function calculateSpotEarnBalanceUsdc(
  account: SpotEarnAccountStateFields,
  reserves: ReadonlyArray<SpotEarnReserveFields>,
): BigNumber | undefined {
  return calculateValuationUsdc(
    account.supplies.map(({ token, supplyValue }) => ({ token, value: supplyValue })),
    reserves,
  );
}

function calculateValuationUsdc(
  positions: ReadonlyArray<{ readonly token: number; readonly value: string }>,
  reserves: ReadonlyArray<SpotEarnReserveFields>,
): BigNumber | undefined {
  const reserveByToken = new Map(reserves.map((reserve) => [reserve.token, reserve]));
  let total = new BigNumber(0);

  for (const position of positions) {
    const value = parseNonNegative(position.value);
    if (value === undefined) return undefined;
    if (value.isZero()) continue;

    const reserve = reserveByToken.get(position.token);
    if (reserve === undefined) return undefined;
    const oraclePx = parseNonNegative(reserve.oraclePx);
    if (oraclePx === undefined) return undefined;
    total = total.plus(value.multipliedBy(oraclePx));
  }

  return total;
}

/**
 * 账户级 Earn 汇总；未知金融输入逐项保持 unknown，不做部分求和。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-borrow-lend-user-state
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-all-borrow-lend-reserve-states
 */
export function calculateSpotEarnSummary(
  account: SpotEarnSummaryAccountStateFields,
  reserves: ReadonlyArray<SpotEarnReserveFields>,
): SpotEarnSummary {
  const totalSuppliedUsdc = calculateValuationUsdc(
    account.supplies.map(({ token, supplyValue }) => ({ token, value: supplyValue })),
    reserves,
  );
  const totalBorrowedUsdc = calculateValuationUsdc(account.borrows, reserves);
  const healthFactor =
    account.healthFactor === null ? undefined : parseNonNegative(account.healthFactor);
  const healthFactorPercent =
    totalBorrowedUsdc?.isGreaterThan(0) === true && healthFactor !== undefined
      ? BigNumber.minimum(healthFactor.multipliedBy(100), MAX_HEALTH_FACTOR_PERCENT)
      : undefined;

  return { totalSuppliedUsdc, totalBorrowedUsdc, healthFactorPercent };
}
