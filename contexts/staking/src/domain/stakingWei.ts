/**
 * 人类输入的十进制 HYPE → 三个写 action(`cDeposit` / `cWithdraw` / `tokenDelegate`)的 `wei` 字段。
 *
 * HL 的 `wei` = HYPE × 1e8 的**整数**,且 SDK 校验它必须是 safe integer 且 >= 1。
 * 全程 BigNumber,只在最后一步落到 number(SDK 边界要求);向下取整,绝不因舍入超出用户可用额。
 * 形态镜像 contexts/vaults/src/domain/vaultTransferAmount.ts。
 */
import BigNumber from "bignumber.js";

import { safeBN, type NumericInput } from "@sigla/shared-kernel";

import { HYPE_WEI_DECIMALS } from "./Staking";

export type StakingAmountIssue =
  "empty" | "nan" | "non-positive" | "below-minimum" | "exceeds-maximum";

/**
 * 上限由 **safe integer 反推**,不是照抄官方输入框的 1e12。
 *
 * SDK 校验 `wei` 必须是 safe integer,而 `1e12 × 1e8 = 1e20` 远超 `MAX_SAFE_INTEGER`(9.007e15)——
 * 照抄官方那个上限会让 ~9007 万 HYPE 以上的输入静默走到 `toNumber()` 精度丢失,
 * 或撞进 SDK 里报一句看不懂的话。这里直接夹在换算后仍安全的那个值上。
 */
const MAX_HYPE = new BigNumber(Number.MAX_SAFE_INTEGER).shiftedBy(-HYPE_WEI_DECIMALS);

function parseAmount(value: NumericInput): BigNumber | null {
  if (value === null || value === undefined || value === "") return null;
  const amount = BigNumber.isBigNumber(value) ? value : new BigNumber(value);
  return amount.isFinite() && !amount.isNaN() ? amount : null;
}

/** MAX 按钮的展示值：向下量化到 8 位,避免比协议侧真实可用额多出一个尾数。 */
export function quantizeStakingMaximum(value: NumericInput): BigNumber {
  const maximum = safeBN(value).decimalPlaces(HYPE_WEI_DECIMALS, BigNumber.ROUND_DOWN);
  return maximum.isNegative() ? new BigNumber(0) : maximum;
}

export function validateStakingAmount(
  value: NumericInput,
  maximum: NumericInput,
): StakingAmountIssue | null {
  if (value === null || value === undefined || value === "") return "empty";
  const amount = parseAmount(value);
  if (amount === null) return "nan";
  if (amount.lte(0)) return "non-positive";
  if (amount.shiftedBy(HYPE_WEI_DECIMALS).integerValue(BigNumber.ROUND_DOWN).lt(1))
    return "below-minimum";
  if (amount.gt(MAX_HYPE) || amount.gt(safeBN(maximum))) return "exceeds-maximum";
  return null;
}

/** 十进制 HYPE → `wei` 整数(SDK 边界只收 number)。 */
export function stakingWei(value: NumericInput): number {
  const amount = parseAmount(value);
  if (amount === null || amount.lte(0)) throw new TypeError("Staking amount must be positive");
  if (amount.gt(MAX_HYPE)) throw new TypeError("Staking amount exceeds protocol maximum");
  const wei = amount.shiftedBy(HYPE_WEI_DECIMALS).integerValue(BigNumber.ROUND_DOWN);
  if (wei.lt(1)) throw new TypeError("Staking amount is below one protocol unit");
  return wei.toNumber();
}
