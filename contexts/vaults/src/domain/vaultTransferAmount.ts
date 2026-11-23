import BigNumber from "bignumber.js";

import { safeBN, type NumericInput } from "@sigla/shared-kernel";

/** 官方 Vault 存取 UI 与 MAX 共用两位；协议整数单位仍为六位，不能拿结算单位当输入精度。 */
export const VAULT_TRANSFER_INPUT_DECIMALS = 2;

export type VaultTransferAmountIssue =
  | "empty"
  | "nan"
  | "malformed"
  | "excess-decimals"
  | "non-positive"
  | "below-deposit-minimum"
  | "exceeds-maximum";

function parseAmount(value: NumericInput): BigNumber | "nan" | "malformed" | "excess-decimals" {
  if (value === null || value === undefined || value === "") return "nan";
  // 保留可解析的纯十进制编辑态，拒绝指数 / 空白 / 符号 / 千分位，避免所见与所签不同。
  if (typeof value === "string" && !/^\d*(?:\.\d*)?$/.test(value)) return "malformed";
  const amount = BigNumber.isBigNumber(value) ? value : new BigNumber(value);
  if (!amount.isFinite() || amount.isNaN()) return "nan";
  const decimals =
    typeof value === "string" ? (value.split(".")[1]?.length ?? 0) : (amount.decimalPlaces() ?? 0);
  if (decimals > VAULT_TRANSFER_INPUT_DECIMALS) return "excess-decimals";
  return amount;
}

/** 官方 MAX 只允许到 0.01 USDC；向下取整避免展示值超过协议侧真实可用额。 */
export function quantizeVaultTransferMaximum(value: NumericInput): BigNumber {
  const maximum = safeBN(value).decimalPlaces(VAULT_TRANSFER_INPUT_DECIMALS, BigNumber.ROUND_DOWN);
  return maximum.isNegative() ? new BigNumber(0) : maximum;
}

export function validateVaultTransferAmount(
  value: NumericInput,
  maximum: NumericInput,
  minimum?: BigNumber,
): VaultTransferAmountIssue | null {
  if (value === null || value === undefined || value === "") return "empty";
  const amount = parseAmount(value);
  if (typeof amount === "string") return amount;
  if (amount.lte(0)) return "non-positive";
  if (minimum !== undefined && amount.lt(minimum)) return "below-deposit-minimum";
  if (amount.gt(safeBN(maximum))) return "exceeds-maximum";
  return null;
}

/** human USDC → vaultTransfer 的 6 位整数单位。 */
export function vaultTransferUsdUnits(value: NumericInput): bigint {
  const amount = parseAmount(value);
  if (typeof amount === "string")
    throw new TypeError(
      `Vault transfer amount must be a decimal with at most ${VAULT_TRANSFER_INPUT_DECIMALS} decimal places`,
    );
  if (amount.lte(0)) throw new TypeError("Vault transfer amount must be positive");
  return BigInt(amount.shiftedBy(6).toFixed(0));
}
