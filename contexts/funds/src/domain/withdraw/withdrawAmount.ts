/**
 * withdrawAmount — USDC 提现金额校验 / 派生（纯函数）。
 *
 * 提现走 HL `withdraw3` user-signed action：金额以 human USDC 字符串提交（"1" = $1），
 * 协议收固定 1 USDC gas 费、从提现金额中扣除（用户无需 Arbitrum ETH），~5 分钟到账。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/bridge
 *
 * 设计要点同 depositAmount：全程 BigNumber；校验失败抛 domain 错误（强类型字段）。
 */
import BigNumber from "bignumber.js";

import { safeBN, type Numeric, type NumericInput } from "@sigla/shared-kernel";

import { InvalidWithdrawAmountError } from "./WithdrawError";

/** HL 提现固定 gas 费（USDC，mainnet/testnet 同值，从提现金额中扣）。 */
export const WITHDRAW_FEE_USDC = "1";
const WITHDRAW_MINIMUM_FEE_MULTIPLIER = "2";
const WITHDRAW_AMOUNT_DECIMALS = 6;

/** 客户端防灰尘最低提现额 = 2 × 实际固定费。 */
export function minimumWithdrawUsdc(): BigNumber {
  return new BigNumber(WITHDRAW_FEE_USDC).multipliedBy(WITHDRAW_MINIMUM_FEE_MULTIPLIER);
}

/** 解析 raw 金额；无法解析（NaN / 空串 / null）返回 null（与 safeBN 的「等价 0」区分开）。 */
function rawBN(v: NumericInput): BigNumber | null {
  if (v === null || v === undefined || v === "") return null;
  if (BigNumber.isBigNumber(v)) return v.isNaN() ? null : v;
  const bn = new BigNumber(v);
  return bn.isNaN() ? null : bn;
}

/** 提现金额的 UI 级校验结果（CTA 文案 / 禁用态的判据，与 assert 同一套规则）。 */
export type WithdrawAmountIssue = "empty" | "nan" | "below-fee" | "exceeds-max";

/**
 * `withdraw3` 可提上限的协议边界值：向下量化到 6 位 USDC 精度，并 clamp 为非负。
 * 显示、MAX 填入、手输校验与 executor 均应消费这个值。
 */
export function quantizeWithdrawMaximum(maxUsdc: NumericInput): BigNumber {
  const quantized = safeBN(maxUsdc).decimalPlaces(WITHDRAW_AMOUNT_DECIMALS, BigNumber.ROUND_DOWN);
  return quantized.isNegative() ? new BigNumber(0) : quantized;
}

/**
 * 提现金额校验（不抛错版，UI 派生 CTA 状态用）：
 * 空输入 → `empty`；无法解析 → `nan`；小于客户端最低提现额 → `below-fee`；
 * 超过可提总额 → `exceeds-max`；合法 → null。
 */
export function validateWithdrawAmount(
  human: NumericInput,
  maxUsdc: Numeric,
  minimumUsdc: Numeric = minimumWithdrawUsdc(),
): WithdrawAmountIssue | null {
  if (human === null || human === undefined || human === "") return "empty";
  const bn = rawBN(human);
  if (bn === null) return "nan";
  const amount = bn.decimalPlaces(WITHDRAW_AMOUNT_DECIMALS, BigNumber.ROUND_DOWN);
  if (amount.isLessThan(safeBN(minimumUsdc))) return "below-fee";
  if (amount.isGreaterThan(safeBN(maxUsdc))) return "exceeds-max";
  return null;
}

/**
 * 提现金额校验（抛错版，executor 入口用）：规则同 {@link validateWithdrawAmount}。
 * 通过则返回截断到 USDC 精度（6 位小数，ROUND_DOWN）的 BigNumber
 * （withdraw3 的 amount 直接用它）。
 */
export function assertWithdrawAmount(
  human: NumericInput,
  maxUsdc: Numeric,
  minimumUsdc: Numeric = minimumWithdrawUsdc(),
): BigNumber {
  const issue = validateWithdrawAmount(human, maxUsdc, minimumUsdc);
  if (issue !== null) {
    const reason = issue === "empty" ? "nan" : issue;
    throw new InvalidWithdrawAmountError(String(human ?? ""), String(maxUsdc), reason);
  }
  return quantizeWithdrawAmount(human);
}

/** 提现实际提交的金额：按 6 位小数向下截断（执行器与 Withdrawal Flow 意图共用，账本核实按它精确比对）。 */
export function quantizeWithdrawAmount(human: NumericInput): BigNumber {
  return safeBN(human).decimalPlaces(WITHDRAW_AMOUNT_DECIMALS, BigNumber.ROUND_DOWN);
}

/** 到账净额 = 提现金额 − 固定费（不为负）。仅作展示派生（You will receive）。 */
export function netWithdrawUsdc(amount: NumericInput): BigNumber {
  const net = safeBN(amount).minus(WITHDRAW_FEE_USDC);
  return net.isNegative() ? new BigNumber(0) : net;
}
