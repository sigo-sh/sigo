import BigNumber from "bignumber.js";

export interface LendingReserveFields {
  readonly token: number;
  readonly supplyYearlyRate: string;
  readonly borrowYearlyRate: string;
  readonly oraclePx: string;
  readonly ltv: string;
  readonly totalSupplied: string;
  readonly totalBorrowed: string;
}

/**
 * Reserve Role：`ltv > 0` 是 Collateral Reserve（只作抵押、贡献可借额度、不生息），
 * `ltv = 0` 是 Quote Reserve（可被借出、供给生息、不贡献可借额度）。
 * 见 https://hyperliquid.gitbook.io/hyperliquid-docs/support/faq/manual-borrows
 */
export type ReserveRole = "collateral" | "quote";

export interface LendingAccountPositionFields {
  readonly token: number;
  readonly supplyBasis: string;
  readonly supplyValue: string;
  readonly borrowBasis: string;
  readonly borrowValue: string;
}

function nonNegative(value: string, label: string): BigNumber {
  const parsed = new BigNumber(value);
  if (!parsed.isFinite() || parsed.isNegative()) throw new Error(`Invalid ${label}`);
  return parsed;
}

function tokenIndex(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`Invalid ${label}`);
  return value;
}

export class LendingReserve {
  readonly token: number;
  readonly supplyYearlyRate: BigNumber;
  readonly borrowYearlyRate: BigNumber;
  readonly oraclePrice: BigNumber;
  readonly ltv: BigNumber;
  readonly totalSupplied: BigNumber;
  readonly totalBorrowed: BigNumber;
  readonly role: ReserveRole;

  constructor(fields: LendingReserveFields) {
    this.token = tokenIndex(fields.token, "lending reserve token");
    this.supplyYearlyRate = nonNegative(fields.supplyYearlyRate, "lending reserve supply rate");
    this.borrowYearlyRate = nonNegative(fields.borrowYearlyRate, "lending reserve borrow rate");
    this.oraclePrice = nonNegative(fields.oraclePx, "lending reserve oracle price");
    this.ltv = nonNegative(fields.ltv, "lending reserve LTV");
    this.totalSupplied = nonNegative(fields.totalSupplied, "lending reserve total supplied");
    this.totalBorrowed = nonNegative(fields.totalBorrowed, "lending reserve total borrowed");
    if (this.ltv.isGreaterThan(1)) throw new Error("Invalid lending reserve LTV");
    this.role = this.ltv.isGreaterThan(0) ? "collateral" : "quote";
  }
}

export class LendingAccountPosition {
  readonly token: number;
  readonly supplyBasis: BigNumber;
  readonly supplyValue: BigNumber;
  readonly borrowBasis: BigNumber;
  readonly borrowValue: BigNumber;

  constructor(fields: LendingAccountPositionFields) {
    this.token = tokenIndex(fields.token, "lending position token");
    this.supplyBasis = nonNegative(fields.supplyBasis, "lending position supply basis");
    this.supplyValue = nonNegative(fields.supplyValue, "lending position supply value");
    this.borrowBasis = nonNegative(fields.borrowBasis, "lending position borrow basis");
    this.borrowValue = nonNegative(fields.borrowValue, "lending position borrow value");
  }

  hasSupply(): boolean {
    return this.supplyValue.isGreaterThan(0);
  }

  hasBorrow(): boolean {
    return this.borrowValue.isGreaterThan(0);
  }
}

const ZERO_POSITION_FIELDS = {
  supplyBasis: "0",
  supplyValue: "0",
  borrowBasis: "0",
  borrowValue: "0",
} as const;

export class LendingAccountState {
  private readonly positions: ReadonlyMap<number, LendingAccountPosition>;
  readonly healthFactor: BigNumber | undefined;

  constructor(fields: ReadonlyArray<LendingAccountPositionFields>, healthFactor?: string | null) {
    this.positions = new Map(
      fields.map((position) => {
        const decoded = new LendingAccountPosition(position);
        return [decoded.token, decoded] as const;
      }),
    );
    this.healthFactor =
      healthFactor === undefined || healthFactor === null
        ? undefined
        : nonNegative(healthFactor, "lending account health factor");
  }

  positionFor(token: number): LendingAccountPosition {
    return (
      this.positions.get(token) ?? new LendingAccountPosition({ token, ...ZERO_POSITION_FIELDS })
    );
  }

  allPositions(): ReadonlyArray<LendingAccountPosition> {
    return [...this.positions.values()];
  }
}
