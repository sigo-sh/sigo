import BigNumber from "bignumber.js";

export type LendingWithdrawIntent =
  { readonly kind: "partial"; readonly amount: string } | { readonly kind: "full" };

export type WithdrawAmountError =
  "required" | "invalid" | "nonPositive" | "overAvailable" | "availableUnknown";

export type WithdrawIntentResult =
  | { readonly valid: true; readonly intent: LendingWithdrawIntent }
  | { readonly valid: false; readonly error: WithdrawAmountError };

const DECIMAL_INPUT = /^(?:\d+(?:\.\d*)?|\.\d+)$/;

/**
 * Withdraw Amount Model：MAX = Available To Withdraw（Collateral 被借款锁住的部分不可取，官方 bundle `Se`）。
 * 手输值为 partial canonical decimal string；只有点 MAX 才是 full（协议 `amount: null` 取到上限）。
 */
export function resolveWithdrawIntent(
  input:
    | {
        readonly kind: "partial";
        readonly input: string;
        readonly availableToWithdraw: BigNumber | undefined;
      }
    | {
        readonly kind: "full";
        readonly availableToWithdraw: BigNumber | undefined;
      },
): WithdrawIntentResult {
  const max = input.availableToWithdraw;
  if (max === undefined || !max.isFinite() || max.isNaN()) {
    return { valid: false, error: "availableUnknown" };
  }
  if (!max.isGreaterThan(0)) return { valid: false, error: "nonPositive" };
  if (input.kind === "full") return { valid: true, intent: { kind: "full" } };

  const value = input.input.trim();
  if (value.length === 0) return { valid: false, error: "required" };
  if (!DECIMAL_INPUT.test(value)) return { valid: false, error: "invalid" };

  const amount = new BigNumber(value);
  if (!amount.isFinite() || amount.isNaN()) return { valid: false, error: "invalid" };
  if (!amount.isGreaterThan(0)) return { valid: false, error: "nonPositive" };
  if (amount.isGreaterThan(max)) return { valid: false, error: "overAvailable" };
  return { valid: true, intent: { kind: "partial", amount: amount.toFixed() } };
}
