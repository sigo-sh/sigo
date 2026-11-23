import BigNumber from "bignumber.js";

import { calculateMaxRepay, type RepayCapacity } from "../../domain/calculators/repayCapacity";

export type LendingRepayIntent =
  { readonly kind: "partial"; readonly amount: string } | { readonly kind: "max" };

export type RepayAmountError =
  "required" | "invalid" | "nonPositive" | "overAvailable" | "availableUnknown";

export type RepayIntentResult =
  | { readonly valid: true; readonly intent: LendingRepayIntent }
  | { readonly valid: false; readonly error: RepayAmountError };

const DECIMAL_INPUT = /^(?:\d+(?:\.\d*)?|\.\d+)$/;

/**
 * Repay Amount Model（非 Portfolio Margin）：MAX = `min(borrowed + 10^-weiDecimals, Spot available)`。
 * 手输值是 partial canonical decimal string，但 ≥ Total Borrowed 时也归 `max`——提交前利息仍在累计，
 * exact 会留下几 wei 残债撞「残债须为 0 或 ≥ $1」被拒（SIGLA-1004 实测）。点 MAX 恒为 `max`（协议 `amount: null`
 * 还 `min(债务含息, Spot available)`：Spot 充足精确还清、Spot 不足按 Spot available 还到底——
 * SIGLA-1004 testnet 实测；免读到提交之间 Spot / 利息漂移让 exact 金额被拒）。
 * capacity unknown（借款或 Spot 余额读不到）不降为零。
 */
export function resolveRepayIntent(
  input:
    | {
        readonly kind: "partial";
        readonly input: string;
        readonly capacity: RepayCapacity | undefined;
      }
    | { readonly kind: "max"; readonly capacity: RepayCapacity | undefined },
): RepayIntentResult {
  if (input.capacity === undefined) return { valid: false, error: "availableUnknown" };
  const max = calculateMaxRepay(input.capacity);
  if (!max.isGreaterThan(0) || !input.capacity.borrowed.isGreaterThan(0)) {
    return { valid: false, error: "nonPositive" };
  }
  if (input.kind === "max") return { valid: true, intent: { kind: "max" } };

  const value = input.input.trim();
  if (value.length === 0) return { valid: false, error: "required" };
  if (!DECIMAL_INPUT.test(value)) return { valid: false, error: "invalid" };

  const amount = new BigNumber(value);
  if (!amount.isFinite() || amount.isNaN()) return { valid: false, error: "invalid" };
  if (!amount.isGreaterThan(0)) return { valid: false, error: "nonPositive" };
  if (amount.isGreaterThan(max)) return { valid: false, error: "overAvailable" };
  if (amount.isGreaterThanOrEqualTo(input.capacity.borrowed)) {
    return { valid: true, intent: { kind: "max" } };
  }
  return { valid: true, intent: { kind: "partial", amount: amount.toFixed() } };
}
