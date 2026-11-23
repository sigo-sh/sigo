import BigNumber from "bignumber.js";

export interface EarnInterestRecordFields {
  readonly time: number;
  /** HL L1 token 名（如 `USDC`）；不是 token index。 */
  readonly token: string;
  readonly borrow: string;
  readonly supply: string;
}

function nonNegative(value: string, label: string): BigNumber {
  const parsed = new BigNumber(value);
  if (!parsed.isFinite() || parsed.isNegative()) throw new Error(`Invalid ${label}`);
  return parsed;
}

/**
 * Earn Interest 的一条时段记录（`userBorrowLendInterest`；近期逐小时，较早的由协议按日聚合）。
 * Paid / Earned 的符号口径照官方 bundle：Paid = −borrow，Earned = supply。
 */
export class EarnInterestRecord {
  readonly time: number;
  readonly token: string;
  /** 协议原值（非负），CSV 导出按原值输出。 */
  readonly borrow: BigNumber;
  readonly supply: BigNumber;

  constructor(fields: EarnInterestRecordFields) {
    if (!Number.isSafeInteger(fields.time) || fields.time < 0) {
      throw new Error("Invalid earn interest time");
    }
    if (fields.token.trim().length === 0) throw new Error("Invalid earn interest token");
    this.time = fields.time;
    this.token = fields.token;
    this.borrow = nonNegative(fields.borrow, "earn interest borrow");
    this.supply = nonNegative(fields.supply, "earn interest supply");
  }

  get id(): string {
    return `${String(this.time)}-${this.token}`;
  }

  /** 借款付息：用户视角为流出，取负。 */
  get paid(): BigNumber {
    return this.borrow.negated();
  }

  get earned(): BigNumber {
    return this.supply;
  }
}
