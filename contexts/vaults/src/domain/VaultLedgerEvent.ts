import type { Address } from "@sigla/shared-kernel";

interface VaultLedgerEventBase {
  readonly time: number;
  readonly hash: string;
  readonly vaultAddress: Address;
}

export interface VaultDepositEvent extends VaultLedgerEventBase {
  readonly kind: "deposit";
  readonly amountUsd: string;
}

export interface VaultWithdrawalEvent extends VaultLedgerEventBase {
  readonly kind: "withdrawal";
  readonly user: Address;
  readonly requestedUsd: string;
  readonly commissionUsd: string;
  readonly closingCostUsd: string;
  readonly basisUsd: string;
  readonly netWithdrawnUsd: string;
}

export type VaultLedgerEvent = VaultDepositEvent | VaultWithdrawalEvent;
