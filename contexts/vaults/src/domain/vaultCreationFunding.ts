import BigNumber from "bignumber.js";

import { VAULT_TRANSFER_INPUT_DECIMALS } from "./vaultTransferAmount";

/**
 * HL legacy vault 创建规则：最低入金 100 USDC，creation fee 10k USDC。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/vaults/for-vault-leaders-legacy
 */
export const VAULT_CREATION_MINIMUM_DEPOSIT_USDC = new BigNumber("100");
export const VAULT_CREATION_FEE_USDC = new BigNumber("10000");
export const VAULT_LEADER_MINIMUM_SHARE_PERCENT = new BigNumber("5");
export const VAULT_LEADER_PROFIT_SHARE_PERCENT = new BigNumber("10");

export type VaultCreationFundingIssue =
  | "required"
  | "invalidAmount"
  | "belowMinimumDeposit"
  | "balanceUnavailable"
  | "insufficientBalance";

export interface VaultCreationFundingAssessment {
  readonly issue: VaultCreationFundingIssue | null;
  readonly requiredBalanceUsdc: BigNumber | null;
}

interface AssessVaultCreationFundingOptions {
  readonly initialDeposit: string;
  readonly availableBalanceUsdc: BigNumber | null;
}

export function assessVaultCreationFunding({
  initialDeposit,
  availableBalanceUsdc,
}: AssessVaultCreationFundingOptions): VaultCreationFundingAssessment {
  if (initialDeposit === "") return { issue: "required", requiredBalanceUsdc: null };

  // 只接受纯十进制编辑态：拒绝指数 / 空白 / 符号 / 千分位，所见与所签一致（ADR-0134）。
  if (!/^\d*(?:\.\d*)?$/.test(initialDeposit)) {
    return { issue: "invalidAmount", requiredBalanceUsdc: null };
  }
  const decimals = initialDeposit.split(".")[1]?.length ?? 0;
  if (decimals > VAULT_TRANSFER_INPUT_DECIMALS) {
    return { issue: "invalidAmount", requiredBalanceUsdc: null };
  }

  const deposit = new BigNumber(initialDeposit);
  if (!deposit.isFinite()) {
    return { issue: "invalidAmount", requiredBalanceUsdc: null };
  }
  if (deposit.isLessThan(VAULT_CREATION_MINIMUM_DEPOSIT_USDC)) {
    return { issue: "belowMinimumDeposit", requiredBalanceUsdc: null };
  }

  const requiredBalanceUsdc = deposit.plus(VAULT_CREATION_FEE_USDC);
  if (availableBalanceUsdc === null || !availableBalanceUsdc.isFinite()) {
    return { issue: "balanceUnavailable", requiredBalanceUsdc };
  }
  if (availableBalanceUsdc.isLessThan(requiredBalanceUsdc)) {
    return { issue: "insufficientBalance", requiredBalanceUsdc };
  }

  return { issue: null, requiredBalanceUsdc };
}
