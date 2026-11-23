import BigNumber from "bignumber.js";

import { VAULT_CREATION_MINIMUM_DEPOSIT_USDC } from "../vaultCreationFunding";

/** 公开 SDK 的 initialUsd 是 USDC × 1e6；禁止截尾后创建另一金额。 */
export function vaultCreationUsdUnits(amount: string): bigint {
  const deposit = new BigNumber(amount.trim());
  if (!deposit.isFinite() || deposit.isLessThan(VAULT_CREATION_MINIMUM_DEPOSIT_USDC)) {
    throw new RangeError("Vault initial deposit must be at least 100 USDC");
  }
  const units = deposit.shiftedBy(6);
  if (!units.isInteger()) throw new RangeError("Vault initial deposit exceeds USDC precision");
  return BigInt(units.toFixed(0));
}
