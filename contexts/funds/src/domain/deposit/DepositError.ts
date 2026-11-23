/**
 * Funds Movement domain 错误。
 */

/** USDC 充值金额非法：无法解析（`nan`）或低于最小充值额（`below-min`）。 */
export class InvalidDepositAmountError extends Error {
  override readonly name = "InvalidDepositAmountError";
  readonly amount: string;
  readonly min: string;
  readonly reason: "nan" | "below-min";

  constructor(amount: string, min: string, reason: "nan" | "below-min", message?: string) {
    super(
      message ??
        (reason === "nan"
          ? `Invalid deposit amount: "${amount}"`
          : `Deposit amount ${amount} below minimum ${min} USDC`),
    );
    this.amount = amount;
    this.min = min;
    this.reason = reason;
  }
}
