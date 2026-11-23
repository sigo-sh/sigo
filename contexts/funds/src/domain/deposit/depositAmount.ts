/**
 * depositAmount — USDC 充值金额换算 / 校验（纯函数）。
 *
 * 充值是 Arbitrum 上一笔 USDC ERC-20 `transfer`，链上金额必须是「最小单位」整数
 * （USDC 6 位精度 → 1 USDC = 1_000_000 units）。把用户输入的 human 金额安全换算成
 * bigint units，并做发起前的金额校验。详见 docs/specs/2026-06-02-hyperliquid-deposit-bridge-design.md。
 *
 * 设计要点：
 * - 全程 BigNumber，禁 Number 算术 / `.toNumber()` 中转（见根 AGENTS.md §金融算术）
 * - safeBN 三守卫复用 shared-kernel；不足一个最小单位的尾数按 ROUND_DOWN 截断（不放大）
 * - 校验失败抛 domain 错误 `InvalidDepositAmountError`（强类型字段）
 */
import BigNumber from "bignumber.js";

import { safeBN, type Numeric, type NumericInput } from "@sigla/shared-kernel";

import { InvalidDepositAmountError } from "./DepositError";

/** 解析 raw 金额；无法解析（NaN / 空串 / null）返回 null（与 safeBN 的「等价 0」区分开）。 */
function rawBN(v: NumericInput): BigNumber | null {
  if (v === null || v === undefined || v === "") return null;
  if (BigNumber.isBigNumber(v)) return v.isNaN() ? null : v;
  const bn = new BigNumber(v);
  return bn.isNaN() ? null : bn;
}

/**
 * human USDC → 最小单位 bigint（floor 截断尾数）。
 * 不做下限校验——校验走 {@link assertDepositAmount}。
 */
export function toUsdcUnits(human: NumericInput, decimals: number): bigint {
  const scale = new BigNumber(10).pow(decimals);
  const units = safeBN(human).multipliedBy(scale).integerValue(BigNumber.ROUND_DOWN);
  return BigInt(units.toFixed(0));
}

/** 充值金额的 UI 级校验结果（CTA 文案 / 禁用态的判据）。 */
export type DepositAmountIssue = "empty" | "nan" | "below-min" | "exceeds-balance";

/**
 * 充值金额校验（不抛错版，UI 派生 CTA 状态用）：
 * 空输入 → `empty`；无法解析 → `nan`；低于最小充值额 → `below-min`；
 * 超过钱包链上余额（balance 已知时）→ `exceeds-balance`；合法 → null。
 */
export function validateDepositAmount(
  human: NumericInput,
  minUsdc: Numeric,
  balanceUsdc: NumericInput,
): DepositAmountIssue | null {
  if (human === null || human === undefined || human === "") return "empty";
  const bn = rawBN(human);
  if (bn === null) return "nan";
  if (bn.isLessThan(safeBN(minUsdc))) return "below-min";
  if (balanceUsdc !== null && balanceUsdc !== undefined && bn.isGreaterThan(safeBN(balanceUsdc))) {
    return "exceeds-balance";
  }
  return null;
}

/** 最小单位 bigint → human USDC（{@link toUsdcUnits} 的逆向，链上余额展示用）。 */
export function fromUsdcUnits(units: bigint, decimals: number): BigNumber {
  const scale = new BigNumber(10).pow(decimals);
  return new BigNumber(units.toString()).dividedBy(scale);
}

/**
 * 充值金额校验：无法解析 → `nan`；小于最小充值额 → `below-min`。
 * 通过则返回解析后的 BigNumber（调用方可复用，避免重复 parse）。
 */
export function assertDepositAmount(human: NumericInput, minUsdc: Numeric): BigNumber {
  const bn = rawBN(human);
  if (bn === null) {
    throw new InvalidDepositAmountError(String(human ?? ""), String(minUsdc), "nan");
  }
  if (bn.isLessThan(safeBN(minUsdc))) {
    throw new InvalidDepositAmountError(bn.toFixed(), String(minUsdc), "below-min");
  }
  return bn;
}
