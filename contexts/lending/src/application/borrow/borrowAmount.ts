import BigNumber from "bignumber.js";

/**
 * Borrow 只有显式额度，没有 `max` 档（SIGLA-1398 包 I）：HL 对 `amount: null` 是「按**执行时**的上限借满」，
 * 借完 health ≈ 0.99999，且界面上看到的额度与实际成交额可能不一样。MAX 因此只是把输入框回填成界面展示的
 * 量化额度（`lendingMaxInputValue`，按 weiDecimals 向下截断），提交的永远是输入框里那个 canonical string。
 * Repay / Withdraw 的 `null` 语义不动（`repayAmount` / `withdrawAmount`）。
 */
export type LendingBorrowIntent = { readonly kind: "partial"; readonly amount: string };

export type BorrowAmountError =
  "required" | "invalid" | "nonPositive" | "overAvailable" | "availableUnknown";

export type BorrowIntentResult =
  | { readonly valid: true; readonly intent: LendingBorrowIntent }
  | { readonly valid: false; readonly error: BorrowAmountError };

const DECIMAL_INPUT = /^(?:\d+(?:\.\d*)?|\.\d+)$/;

/**
 * Borrow Amount Model：上限 = 该 Quote Reserve 的 Max Borrow（Available To Borrow ÷ oraclePx）。
 * 点 MAX 与手输一样，都是输入框里的 partial canonical decimal string；超过实时 Max Borrow ⇒
 * `overAvailable`（oracle 漂移让上限缩小时，用户看到「余额不足」而不是被静默改额）。
 * 对照：官方 Borrow MAX 展示 `Available To Borrow ÷ oraclePx`（spike 实测 37.40709943 USDC =
 * 1 × px × 0.65 − 10.00000057，FINDINGS 表），本模型展示口径同官方、提交口径改为显式额度。
 * Max Borrow unknown 不降为零。
 */
export function resolveBorrowIntent(input: {
  readonly kind: "partial";
  readonly input: string;
  readonly maxBorrow: BigNumber | undefined;
}): BorrowIntentResult {
  const max = input.maxBorrow;
  if (max === undefined || !max.isFinite() || max.isNaN()) {
    return { valid: false, error: "availableUnknown" };
  }
  if (!max.isGreaterThan(0)) return { valid: false, error: "nonPositive" };
  const value = input.input.trim();
  if (value.length === 0) return { valid: false, error: "required" };
  if (!DECIMAL_INPUT.test(value)) return { valid: false, error: "invalid" };

  const amount = new BigNumber(value);
  if (!amount.isFinite() || amount.isNaN()) return { valid: false, error: "invalid" };
  if (!amount.isGreaterThan(0)) return { valid: false, error: "nonPositive" };
  if (amount.isGreaterThan(max)) return { valid: false, error: "overAvailable" };
  return { valid: true, intent: { kind: "partial", amount: amount.toFixed() } };
}
