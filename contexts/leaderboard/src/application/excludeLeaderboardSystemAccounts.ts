import { hyperUnitTreasuryAddresses, type Network } from "@sigla/shared-kernel";

import type { LeaderboardRow } from "../domain/LeaderboardRow";
import type { LeaderboardVaultSummary } from "../domain/LeaderboardVaultSummary";

const SYSTEM_ADDRESS = "0xffffffffffffffffffffffffffffffffffffffff";

export function leaderboardExcludedAddresses(
  vaults: readonly LeaderboardVaultSummary[],
  network: Network,
): ReadonlySet<string> {
  return new Set([
    SYSTEM_ADDRESS,
    ...hyperUnitTreasuryAddresses(network).map((address) => address.toLowerCase()),
    ...vaults.filter((vault) => vault.isProtocolVault).map((vault) => vault.address.toLowerCase()),
  ]);
}

export function excludeLeaderboardSystemAccounts(
  rows: readonly LeaderboardRow[],
  excludedAddresses: ReadonlySet<string>,
): readonly LeaderboardRow[] {
  const normalized = new Set([...excludedAddresses].map((address) => address.toLowerCase()));
  return rows.filter((row) => !normalized.has(row.address.toLowerCase()));
}
