import BigNumber from "bignumber.js";

/** 官方 Vault Deposit 容量先 floor 到六位；MAX 展示与回填再沿金额入口取两位。 */
export function quantizeVaultDepositAvailableBalance(value: BigNumber | null): BigNumber | null {
  return value === null ? null : value.decimalPlaces(6, BigNumber.ROUND_DOWN);
}

/** 官方 Create Vault 可用余额 floor 到两位，保留未知余额的 nullable 契约。 */
export function quantizeVaultCreationAvailableBalance(value: BigNumber | null): BigNumber | null {
  return value === null ? null : value.decimalPlaces(2, BigNumber.ROUND_DOWN);
}
