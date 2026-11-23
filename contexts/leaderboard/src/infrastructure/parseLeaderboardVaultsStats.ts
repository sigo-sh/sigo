import { asAddress, isValidAddress } from "@sigla/shared-kernel";

import { LeaderboardVaultSummary } from "../domain/LeaderboardVaultSummary";

function fail(): never {
  throw new Error("Invalid leaderboard vaults stats response");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseSummary(value: unknown): LeaderboardVaultSummary {
  if (!isRecord(value) || !isRecord(value["summary"])) fail();
  const summary = value["summary"];
  const address = summary["vaultAddress"];
  const name = summary["name"];
  const relationship = summary["relationship"];
  if (!isValidAddress(address) || typeof name !== "string" || !isRecord(relationship)) fail();
  const relationshipType = relationship["type"];
  if (typeof relationshipType !== "string") fail();
  return new LeaderboardVaultSummary({
    address: asAddress(address.toLowerCase()),
    name,
    relationshipType,
  });
}

export function parseLeaderboardVaultsStats(value: unknown): readonly LeaderboardVaultSummary[] {
  if (!Array.isArray(value)) fail();
  return value.map(parseSummary);
}
