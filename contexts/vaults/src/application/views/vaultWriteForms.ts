/**
 * Vault 存取 / 创建表单的评估：壳传 detail / 表单输入 / 可用余额，拿上限、校验结果、锁定判据与规则常量，
 * 量化 / 校验 / 锁定公式留在 domain（ADR-0009）。写动作仍走 `useVaultTransfer` / `useCreateVault`。
 */
import type BigNumber from "bignumber.js";

import { quantizeVaultCreationAvailableBalance } from "../../domain/calculators/vaultAvailableBalance";
import { vaultDepositMinimumUsd } from "../../domain/calculators/vaultDepositMinimum";
import {
  isVaultWithdrawLocked,
  vaultDepositLockupDays,
  type VaultDetail,
} from "../../domain/Vault";
import {
  assessVaultCreationText,
  type VaultCreationTextAssessment,
} from "../../domain/vaultCreation";
import {
  assessVaultCreationFunding,
  VAULT_CREATION_FEE_USDC,
  VAULT_CREATION_MINIMUM_DEPOSIT_USDC,
  VAULT_LEADER_MINIMUM_SHARE_PERCENT,
  VAULT_LEADER_PROFIT_SHARE_PERCENT,
  type VaultCreationFundingAssessment,
} from "../../domain/vaultCreationFunding";
import {
  quantizeVaultTransferMaximum,
  validateVaultTransferAmount,
  VAULT_TRANSFER_INPUT_DECIMALS,
  type VaultTransferAmountIssue,
} from "../../domain/vaultTransferAmount";
import { canDepositIntoVault, vaultWithdrawableEquityUsd } from "../vaultDetail";
import { formatVaultApr, formatVaultUsd } from "../vaultDiscovery";

export interface VaultTransferAmountInput {
  readonly detail: VaultDetail;
  readonly isDeposit: boolean;
  /** Deposit 的可用 USDC；未知 → null。Withdraw 不读。 */
  readonly availableDepositUsdc: BigNumber | null;
  readonly amount: string;
  /** 判锁定期用的当前时刻（壳的时钟）。 */
  readonly nowMs: number;
}

export interface VaultTransferAmountModel {
  /** 金额输入框允许的小数位（官方存取 UI 与 MAX 共用两位）。 */
  readonly inputDecimals: number;
  /** MAX（0.01 USDC 向下取）；Deposit 可用额未知 → null。 */
  readonly maximum: BigNumber | null;
  /** Deposit 最低额（官方按 vault 规模给）。 */
  readonly minimumDepositUsd: BigNumber;
  readonly issue: VaultTransferAmountIssue | null;
  /** Withdraw 仍在存入锁定期内。 */
  readonly locked: boolean;
  /** 锁定到期时刻；未锁定 → null。 */
  readonly lockupUntil: number | null;
  /** 存入锁定天数（HLP 4 天 / user vault 1 天）。 */
  readonly lockupDays: number;
  /** vault 侧放行：Deposit 看可存入判定，Withdraw 看锁定期。 */
  readonly vaultAllows: boolean;
  readonly text: {
    /** Deposit 的 MAX（2dp USD）；未知 → null。 */
    readonly maximum: string | null;
    /** Withdraw 上限口径的 vault equity（2dp USD）。 */
    readonly withdrawable: string;
    readonly apr: string;
    readonly leaderCommission: string;
  };
}

/** 存取金额表单：上限 / 最低额 / 校验 / 锁定期，两壳共用。 */
export function vaultTransferAmountModel(
  input: VaultTransferAmountInput,
): VaultTransferAmountModel {
  const { detail, isDeposit } = input;
  const withdrawableUsd = vaultWithdrawableEquityUsd(detail);
  const available = isDeposit ? input.availableDepositUsdc : withdrawableUsd;
  const maximum = available === null ? null : quantizeVaultTransferMaximum(available);
  const minimumDepositUsd = vaultDepositMinimumUsd(detail);
  const locked = !isDeposit && isVaultWithdrawLocked(detail, input.nowMs);
  return {
    inputDecimals: VAULT_TRANSFER_INPUT_DECIMALS,
    maximum,
    minimumDepositUsd,
    issue: validateVaultTransferAmount(
      input.amount,
      maximum,
      isDeposit ? minimumDepositUsd : undefined,
    ),
    locked,
    lockupUntil: locked && detail.followerState !== null ? detail.followerState.lockupUntil : null,
    lockupDays: vaultDepositLockupDays(detail.kind),
    vaultAllows: isDeposit ? canDepositIntoVault(detail) : !locked,
    text: {
      maximum: maximum === null ? null : formatVaultUsd(maximum.toFixed(), 2),
      withdrawable: formatVaultUsd(withdrawableUsd, 2),
      apr: formatVaultApr(detail.aprPct),
      leaderCommission: formatVaultApr(detail.leaderCommissionPct),
    },
  };
}

export interface VaultCreationRules {
  readonly minimumDepositUsdc: BigNumber;
  readonly feeUsdc: BigNumber;
  readonly leaderMinimumSharePercent: BigNumber;
  readonly leaderProfitSharePercent: BigNumber;
  /** 初始存款输入允许的小数位。 */
  readonly inputDecimals: number;
}

/** HL legacy vault 创建规则（最低入金 / creation fee / leader 份额）。 */
export const VAULT_CREATION_RULES: VaultCreationRules = {
  minimumDepositUsdc: VAULT_CREATION_MINIMUM_DEPOSIT_USDC,
  feeUsdc: VAULT_CREATION_FEE_USDC,
  leaderMinimumSharePercent: VAULT_LEADER_MINIMUM_SHARE_PERCENT,
  leaderProfitSharePercent: VAULT_LEADER_PROFIT_SHARE_PERCENT,
  inputDecimals: VAULT_TRANSFER_INPUT_DECIMALS,
};

export interface VaultCreationAssessmentInput {
  readonly name: string;
  readonly description: string;
  readonly initialDeposit: string;
  /** 可动用余额原值；未知 → null（本函数按官方 floor 到两位）。 */
  readonly availableBalanceUsdc: BigNumber | null;
}

export interface VaultCreationAssessment {
  /** floor 到两位后的可用余额；未知 → null。 */
  readonly availableBalanceUsdc: BigNumber | null;
  readonly funding: VaultCreationFundingAssessment;
  readonly name: VaultCreationTextAssessment;
  readonly description: VaultCreationTextAssessment;
  readonly canSubmit: boolean;
}

/** 创建表单的名称 / 描述 / 初始存款评估。 */
export function assessVaultCreation(input: VaultCreationAssessmentInput): VaultCreationAssessment {
  const availableBalanceUsdc = quantizeVaultCreationAvailableBalance(input.availableBalanceUsdc);
  const funding = assessVaultCreationFunding({
    initialDeposit: input.initialDeposit,
    availableBalanceUsdc,
  });
  const name = assessVaultCreationText(input.name, "name");
  const description = assessVaultCreationText(input.description, "description");
  return {
    availableBalanceUsdc,
    funding,
    name,
    description,
    canSubmit: funding.issue === null && name.issue === null && description.issue === null,
  };
}
