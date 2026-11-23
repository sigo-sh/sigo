import { safeBN, type Address } from "@sigla/shared-kernel";

import type { RawVaultDetail } from "../application/vaultDetailMapper";
import type { VaultDepositorEquity } from "../domain/Vault";
import type { VaultLedgerEvent } from "../domain/VaultLedgerEvent";

interface UserVaultEquityResponse {
  readonly vaultAddress: Address;
  readonly equity: string;
  readonly lockedUntilTimestamp: number;
}

interface RawVaultDepositDelta {
  readonly type: "vaultDeposit";
  readonly vault: Address;
  readonly usdc: string;
}

interface RawVaultWithdrawalDelta {
  readonly type: "vaultWithdraw";
  readonly vault: Address;
  readonly user: Address;
  readonly requestedUsd: string;
  readonly commission: string;
  readonly closingCost: string;
  readonly basis: string;
  readonly netWithdrawnUsd: string;
}

interface RawVaultLedgerUpdate {
  readonly time: number;
  readonly hash: string;
  readonly delta: { readonly type: string };
}

type RawVaultLedgerDelta = RawVaultDepositDelta | RawVaultWithdrawalDelta;

const VAULT_LEDGER_HISTORY_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;

function isVaultLedgerDelta(delta: { readonly type: string }): delta is RawVaultLedgerDelta {
  const fields = delta as { readonly type: string } & Record<string, unknown>;
  if (delta.type === "vaultDeposit") {
    return typeof fields["vault"] === "string" && typeof fields["usdc"] === "string";
  }
  return (
    delta.type === "vaultWithdraw" &&
    typeof fields["vault"] === "string" &&
    typeof fields["user"] === "string" &&
    typeof fields["requestedUsd"] === "string" &&
    typeof fields["commission"] === "string" &&
    typeof fields["closingCost"] === "string" &&
    typeof fields["basis"] === "string" &&
    typeof fields["netWithdrawnUsd"] === "string"
  );
}

function mapVaultLedgerUpdate(row: RawVaultLedgerUpdate): VaultLedgerEvent | null {
  if (!isVaultLedgerDelta(row.delta)) return null;
  if (row.delta.type === "vaultDeposit") {
    return {
      kind: "deposit",
      time: row.time,
      hash: row.hash,
      vaultAddress: row.delta.vault,
      amountUsd: safeBN(row.delta.usdc).toFixed(),
    };
  }
  return {
    kind: "withdrawal",
    time: row.time,
    hash: row.hash,
    vaultAddress: row.delta.vault,
    user: row.delta.user,
    requestedUsd: safeBN(row.delta.requestedUsd).toFixed(),
    commissionUsd: safeBN(row.delta.commission).toFixed(),
    closingCostUsd: safeBN(row.delta.closingCost).toFixed(),
    basisUsd: safeBN(row.delta.basis).toFixed(),
    netWithdrawnUsd: safeBN(row.delta.netWithdrawnUsd).toFixed(),
  };
}

export interface VaultsInfoClient {
  userVaultEquities(params: {
    readonly user: Address;
  }): Promise<readonly UserVaultEquityResponse[]>;
  vaultDetails(params: {
    readonly vaultAddress: Address;
    readonly user?: Address;
  }): Promise<RawVaultDetail | null>;
  userNonFundingLedgerUpdates(params: {
    readonly user: Address;
    readonly startTime?: number;
    readonly endTime?: number | null;
  }): Promise<readonly RawVaultLedgerUpdate[]>;
}

export class VaultsInfoRepository {
  private readonly client: VaultsInfoClient;
  private readonly now: () => number;

  constructor(client: VaultsInfoClient, now: () => number = Date.now) {
    this.client = client;
    this.now = now;
  }

  async getUserVaultEquities(user: Address): Promise<readonly VaultDepositorEquity[]> {
    const rows = await this.client.userVaultEquities({ user });
    return rows.map((row) => ({
      vaultAddress: row.vaultAddress,
      equityUsd: row.equity,
      lockedUntilTimestamp: row.lockedUntilTimestamp,
    }));
  }

  async getVaultDetails(
    vaultAddress: Address,
    user: Address | undefined,
  ): Promise<RawVaultDetail | null> {
    return this.client.vaultDetails({
      vaultAddress,
      ...(user ? { user } : {}),
    });
  }

  async getVaultLedgerHistory(
    user: Address,
    startTime: number = this.now() - VAULT_LEDGER_HISTORY_WINDOW_MS,
  ): Promise<readonly VaultLedgerEvent[]> {
    const rows = await this.client.userNonFundingLedgerUpdates({
      user,
      startTime,
    });
    return rows
      .flatMap((row) => {
        const event = mapVaultLedgerUpdate(row);
        return event === null ? [] : [event];
      })
      .sort((left, right) => right.time - left.time);
  }
}
