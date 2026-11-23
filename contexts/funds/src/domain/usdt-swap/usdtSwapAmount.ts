/**
 * usdtSwapAmount — USDT 兑换充值的金额校验与 quote 充分性判据（SIGLA-879，纯函数）。
 *
 * 两道门，都在签名前：
 * 1. 输入的 USDT 金额本身：非空 / 可解析 / 精度不超 USDT decimals / ≥ capability 最小额 /
 *    不超钱包 USDT 余额（余额已知时）。
 * 2. quote 的**最坏到手额**（`toAmountMin`）必须 ≥ 当前 USDC deposit route 的最小充值额——
 *    否则 swap 成功后 deposit 必然被拒（Bridge2 低于 5 USDC 甚至直接丢币），用户会平白多出
 *    一笔「钱包里的 USDC」。LI.FI 对极小额照样给 quote（spike：`fromAmount=1` 不拒），所以这道门
 *    只能由本端守。deposit 最小额未知 ⇒ fail closed。
 */
import BigNumber from "bignumber.js";

import { safeBN, type Numeric, type NumericInput } from "@sigla/shared-kernel";

export type UsdtSwapAmountIssue =
  "empty" | "nan" | "too-precise" | "below-minimum" | "exceeds-balance";

export function validateUsdtSwapAmount(
  human: NumericInput,
  minimum: Numeric,
  balance: NumericInput,
  decimals: number,
): UsdtSwapAmountIssue | null {
  if (human === null || human === undefined || human === "") return "empty";
  const amount = new BigNumber(human);
  if (!amount.isFinite() || amount.isLessThanOrEqualTo(0)) return "nan";
  if ((amount.decimalPlaces() ?? 0) > decimals) return "too-precise";
  if (amount.isLessThan(safeBN(minimum))) return "below-minimum";
  if (balance !== null && balance !== undefined && amount.isGreaterThan(safeBN(balance))) {
    return "exceeds-balance";
  }
  return null;
}

/** human → 最小单位 bigint。调用方须先过 {@link validateUsdtSwapAmount}（精度不超即无截断）。 */
export function toUsdtUnits(human: NumericInput, decimals: number): bigint {
  const units = safeBN(human).shiftedBy(decimals).integerValue(BigNumber.ROUND_DOWN);
  return BigInt(units.toFixed(0));
}

/** quote 最坏到手 USDC 是否够当前 deposit route 的最小额；最小额未知 ⇒ false。 */
export function usdtSwapOutputCoversDeposit(
  toAmountMinUsdc: NumericInput,
  depositMinimumUsdc: Numeric | null,
): boolean {
  if (depositMinimumUsdc === null) return false;
  return safeBN(toAmountMinUsdc).isGreaterThanOrEqualTo(safeBN(depositMinimumUsdc));
}
