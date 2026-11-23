import { safeBN, type Address } from "@sigla/shared-kernel";

import {
  isTopLevelVaultRelationship,
  type VaultDepositorEquity,
  type VaultDiscoveryItem,
  type VaultKind,
  type VaultPortfolioRange,
  type VaultSnapshotByRange,
} from "../domain/Vault";

export interface VaultStatsSummary {
  readonly name: string;
  readonly vaultAddress: Address;
  readonly leader: Address;
  readonly tvl: string;
  readonly isClosed: boolean;
  readonly relationship: { readonly type: string };
  readonly createTimeMillis: number;
}

export interface VaultStatsRow {
  readonly apr: number;
  readonly pnls: ReadonlyArray<readonly [VaultPortfolioRange, readonly string[]]>;
  readonly summary: VaultStatsSummary;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const PROTOCOL_VAULT_DESCRIPTIONS = new Map<string, string>([
  [
    "0xdfc24b077bc1425ad1dea75bcb6f8158e10df303",
    "Community-owned market-making and liquidation vault.",
  ],
  ["0x63c621a33714ec48660e32f2374895c8026a3a00", "Protocol liquidator vault."],
]);
const PROTOCOL_VAULT_NAME_DESCRIPTIONS = new Map<string, string>([
  ["Hyperliquidity Provider (HLP)", "Community-owned market-making and liquidation vault."],
  ["Liquidator", "Protocol liquidator vault."],
]);

function normalizeAddressKey(address: string): string {
  return address.toLowerCase();
}

function deriveSymbol(name: string): string {
  if (name.includes("HLP")) return "HLP";
  const letters = name.match(/[A-Za-z0-9]+/g) ?? [];
  const compact = letters
    .map((word) => word.charAt(0))
    .join("")
    .slice(0, 3)
    .toUpperCase();
  return compact || "V";
}

function classifyVaultKind(summary: VaultStatsSummary): VaultKind {
  if (PROTOCOL_VAULT_DESCRIPTIONS.has(normalizeAddressKey(summary.vaultAddress))) {
    return "protocol";
  }
  return PROTOCOL_VAULT_NAME_DESCRIPTIONS.has(summary.name) ? "protocol" : "user";
}

/** stats-data `pnls` 原样保留全部 range，不拿某一档冒充其余（SIGLA-1295）。 */
function snapshotFromPnls(pnls: VaultStatsRow["pnls"]): VaultSnapshotByRange {
  const snapshot: Partial<Record<VaultPortfolioRange, readonly string[]>> = {};
  for (const [range, values] of pnls) {
    snapshot[range] = values;
  }
  return snapshot;
}

function ageDays(createTimeMillis: number, nowMs: number): number {
  return Math.max(0, Math.trunc((nowMs - createTimeMillis) / DAY_MS));
}

export function mapVaultDiscoveryItems(
  statsRows: readonly VaultStatsRow[],
  userEquities: readonly VaultDepositorEquity[],
  nowMs: number = Date.now(),
): readonly VaultDiscoveryItem[] {
  const equityByVault = new Map(
    userEquities.map((equity) => [normalizeAddressKey(equity.vaultAddress), equity.equityUsd]),
  );

  return statsRows
    .filter(({ summary }) => isTopLevelVaultRelationship(summary.relationship.type))
    .map(({ apr, pnls, summary }) => {
      const addressKey = normalizeAddressKey(summary.vaultAddress);
      return {
        id: summary.vaultAddress,
        name: summary.name,
        symbol: deriveSymbol(summary.name),
        kind: classifyVaultKind(summary),
        status: summary.isClosed ? "closed" : "open",
        leader: summary.leader,
        aprPct: safeBN(String(apr)).times(100).toFixed(),
        tvlUsd: summary.tvl,
        yourDepositUsd: equityByVault.get(addressKey) ?? "0",
        ageDays: ageDays(summary.createTimeMillis, nowMs),
        description:
          PROTOCOL_VAULT_DESCRIPTIONS.get(addressKey) ??
          PROTOCOL_VAULT_NAME_DESCRIPTIONS.get(summary.name) ??
          "",
        snapshot: snapshotFromPnls(pnls),
      };
    });
}
