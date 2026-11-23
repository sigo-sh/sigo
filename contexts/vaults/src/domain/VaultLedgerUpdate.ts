/**
 * vault 详情 Deposits and Withdrawals 的读记录：被观察 vault 地址的 HL `userNonFundingLedgerUpdates` 里
 * vault 类的一条账本变动，字段名沿用 HL wire。
 *
 * 只取 Parent Vault **自身**账本、不合并 Component Vault（SIGLA-983 编排决策 5）：官方 30 行全部命中 parent
 * 账本，且 parent↔component 划转在两边账本同 hash 各记一次，合并会双记（FINDINGS「流水类 tab」）。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-a-users-funding-history-or-non-funding-ledger-updates
 */
import type { Address } from "@sigla/shared-kernel";

interface VaultLedgerUpdateBase {
  /** 记这条账的地址（= 被观察的 vault）。账户价值变动的方向以它为视角。 */
  readonly address: Address;
  readonly time: number;
  readonly hash: string;
}

/**
 * leader 创建 vault 时的首笔存入。官方 UI 对同一 tx 的 Fee 列印 `--`（SIGLA-1309 实测落定，SIGLA-988
 * 「推定值」改为确定不收），故不收 wire 的 `fee` 字段，壳侧 Fee 列固定印占位符。
 */
export interface VaultCreateLedgerUpdate extends VaultLedgerUpdateBase {
  readonly kind: "vaultCreate";
  readonly vault: Address;
  readonly usdc: string;
}

/** 存入 `vault`。`vault` ≠ 记账地址时是记账地址往别的 vault 存（Parent Vault → Component Vault）。 */
export interface VaultDepositLedgerUpdate extends VaultLedgerUpdateBase {
  readonly kind: "vaultDeposit";
  readonly vault: Address;
  readonly usdc: string;
}

/** `user` 从 `vault` 提取。`vault` ≠ 记账地址时是记账地址从别的 vault 提回（Component Vault → Parent Vault）。 */
export interface VaultWithdrawLedgerUpdate extends VaultLedgerUpdateBase {
  readonly kind: "vaultWithdraw";
  readonly vault: Address;
  readonly user: Address;
  readonly requestedUsd: string;
  readonly commission: string;
  readonly closingCost: string;
  readonly basis: string;
  readonly netWithdrawnUsd: string;
}

/** leader 把 vault 资金按份额派发给存款人。 */
export interface VaultDistributionLedgerUpdate extends VaultLedgerUpdateBase {
  readonly kind: "vaultDistribution";
  readonly vault: Address;
  readonly usdc: string;
}

export type VaultLedgerUpdate =
  | VaultCreateLedgerUpdate
  | VaultDepositLedgerUpdate
  | VaultWithdrawLedgerUpdate
  | VaultDistributionLedgerUpdate;

export type VaultLedgerUpdateKind = VaultLedgerUpdate["kind"];
