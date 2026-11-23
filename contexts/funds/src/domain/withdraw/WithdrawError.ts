/**
 * Funds Movement domain 错误（提现侧）。
 */

/**
 * USDC 提现金额非法：无法解析（`nan`）、不大于固定 gas 费（`below-fee`）
 * 或超过可提总额（`exceeds-max`）。
 */
export class InvalidWithdrawAmountError extends Error {
  override readonly name = "InvalidWithdrawAmountError";
  readonly amount: string;
  readonly max: string;
  readonly reason: "nan" | "below-fee" | "exceeds-max";

  constructor(amount: string, max: string, reason: "nan" | "below-fee" | "exceeds-max") {
    super(
      reason === "nan"
        ? `Invalid withdraw amount: "${amount}"`
        : reason === "below-fee"
          ? `Withdraw amount ${amount} must exceed the fixed fee`
          : `Withdraw amount ${amount} exceeds withdrawable ${max} USDC`,
    );
    this.amount = amount;
    this.max = max;
    this.reason = reason;
  }
}

/**
 * 提现写路径的失败落地口径（与 perps `OrderWriteError` 同一套三档语义）：
 * - `preDispatch`：请求根本没发出去（用户在钱包拒签、签名前校验失败、链切换失败）。
 * - `rejected`：HL 明确回了拒绝（`ApiRequestError` / 非 2xx 响应）——确定没成交。
 * - `ambiguous`：传输层在途失败，请求**可能**已经落到 HL，结果未知。
 */
export type WithdrawWriteFailureKind = "preDispatch" | "rejected" | "ambiguous";

/** 执行器标注过落地口径的提现写失败；未标注的错误一律按未知处理（见下）。 */
export class WithdrawWriteError extends Error {
  override readonly name = "WithdrawWriteError";
  readonly kind: WithdrawWriteFailureKind;
  /**
   * 本次失败**之前已经落地**的 spot→perp 划转金额（分离账户的第一腿），没有则 null。
   *
   * 非 null 意味着账户状态已经被这次尝试改动过：`kind` 说的只是**提现本身**没提交，
   * 壳在放行重试前必须先重读余额——拿旧的 `withdrawable` 再算一次缺口会重复划转第二笔。
   */
  readonly settledSpotToPerpUsdc: string | null;

  constructor(
    kind: WithdrawWriteFailureKind,
    message: string,
    options?: ErrorOptions & { readonly settledSpotToPerpUsdc?: string | null },
  ) {
    super(message, options);
    this.kind = kind;
    this.settledSpotToPerpUsdc = options?.settledSpotToPerpUsdc ?? null;
  }
}

/**
 * 壳消费的落地口径：`notSubmitted` 才允许「安全重试」，`unknown` 必须要求用户先核账户/资金历史。
 *
 * fail closed 到 `unknown`：把不认识的错误讲成「确定没提交」，等于在钱可能已经出账时诱导用户
 * 再提一次。壳不得靠异常文本自己猜这一档。
 */
export type WithdrawSubmissionDisposition = "notSubmitted" | "unknown";

export function withdrawSubmissionDisposition(error: unknown): WithdrawSubmissionDisposition {
  if (error instanceof InvalidWithdrawAmountError) return "notSubmitted";
  if (error instanceof WithdrawWriteError) {
    return error.kind === "ambiguous" ? "unknown" : "notSubmitted";
  }
  return "unknown";
}
