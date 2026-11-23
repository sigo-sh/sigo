import BigNumber from "bignumber.js";

export type LendingSupplyIntent =
  { readonly kind: "exact"; readonly amount: string } | { readonly kind: "full" };

export type SupplyAmountError =
  "required" | "invalid" | "nonPositive" | "overBalance" | "balanceUnknown";

export type SupplyIntentResult =
  | { readonly valid: true; readonly intent: LendingSupplyIntent }
  | { readonly valid: false; readonly error: SupplyAmountError };

const DECIMAL_INPUT = /^(?:\d+(?:\.\d*)?|\.\d+)$/;

export function resolveSupplyIntent(
  input:
    | {
        readonly kind: "exact";
        readonly input: string;
        readonly available: BigNumber | undefined;
      }
    | {
        readonly kind: "full";
        readonly available: BigNumber | undefined;
      },
): SupplyIntentResult {
  if (input.available === undefined || !input.available.isFinite() || input.available.isNaN()) {
    return { valid: false, error: "balanceUnknown" };
  }
  if (!input.available.isGreaterThan(0)) return { valid: false, error: "nonPositive" };
  if (input.kind === "full") return { valid: true, intent: { kind: "full" } };

  const value = input.input.trim();
  if (value.length === 0) return { valid: false, error: "required" };
  if (!DECIMAL_INPUT.test(value)) return { valid: false, error: "invalid" };

  const amount = new BigNumber(value);
  if (!amount.isFinite() || amount.isNaN()) return { valid: false, error: "invalid" };
  if (!amount.isGreaterThan(0)) return { valid: false, error: "nonPositive" };
  if (amount.isGreaterThan(input.available)) return { valid: false, error: "overBalance" };
  return { valid: true, intent: { kind: "exact", amount: amount.toFixed() } };
}
