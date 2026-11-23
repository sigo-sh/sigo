import BigNumber from "bignumber.js";

/** `borrowLend` 账本变体的四种操作（`userNonFundingLedgerUpdates`，SDK 0.33.1 合同）。 */
export type EarnActionOperation = "supply" | "withdraw" | "borrow" | "repay";

export interface EarnActionFields {
  readonly time: number;
  /** L1 交易 hash（链 explorer 链接用）。 */
  readonly hash: string;
  /** HL L1 token 名（如 `USDC`）；不是 token index。 */
  readonly token: string;
  readonly operation: EarnActionOperation;
  readonly amount: string;
  readonly interestAmount: string;
}

function nonNegative(value: string, label: string): BigNumber {
  const parsed = new BigNumber(value);
  if (!parsed.isFinite() || parsed.isNegative()) throw new Error(`Invalid ${label}`);
  return parsed;
}

/**
 * Earn Action：账本中 `borrowLend` 变体的一条记录。
 * Supply / Repay 资金从 Trading Account 进 Earn，Borrow / Withdraw 反向（官方 bundle 同口径）。
 */
export class EarnAction {
  readonly time: number;
  readonly hash: string;
  readonly token: string;
  readonly operation: EarnActionOperation;
  readonly amount: BigNumber;
  /** 本次操作结算的利息；不计入 Account Value Change（官方口径）。 */
  readonly interestAmount: BigNumber;

  constructor(fields: EarnActionFields) {
    if (!Number.isSafeInteger(fields.time) || fields.time < 0) {
      throw new Error("Invalid earn action time");
    }
    if (fields.hash.trim().length === 0) throw new Error("Invalid earn action hash");
    if (fields.token.trim().length === 0) throw new Error("Invalid earn action token");
    this.time = fields.time;
    this.hash = fields.hash;
    this.token = fields.token;
    this.operation = fields.operation;
    this.amount = nonNegative(fields.amount, "earn action amount");
    this.interestAmount = nonNegative(fields.interestAmount, "earn action interest");
  }

  /** REST 首屏与 WS 增量去重键。 */
  get id(): string {
    return `${String(this.time)}-${this.hash}-${this.token}-${this.operation}`;
  }

  /** 资金是否从 Trading Account 流入 Earn（Supply / Repay）。 */
  get isIntoEarn(): boolean {
    return this.operation === "supply" || this.operation === "repay";
  }
}
