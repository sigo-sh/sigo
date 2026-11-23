import { isValidAddress } from "@sigla/shared-kernel";

import type { VaultStatsRow } from "../application/vaultDiscoveryMapper";

export interface VaultsStatsRepositoryDeps {
  readonly statsUrl: string;
}

interface ParsedVaultStatsSummary {
  readonly name: string;
  readonly vaultAddress: VaultStatsRow["summary"]["vaultAddress"];
  readonly leader: VaultStatsRow["summary"]["leader"];
  readonly tvl: string;
  readonly isClosed: boolean;
  readonly relationship: Record<string, unknown>;
  readonly createTimeMillis: number;
}

interface ParsedVaultStatsRow {
  readonly apr: number;
  readonly pnls: unknown;
  readonly summary: ParsedVaultStatsSummary;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isRawVaultStatsRow(value: unknown): value is ParsedVaultStatsRow {
  if (!isRecord(value) || !isRecord(value["summary"])) return false;
  const summary = value["summary"];
  return (
    typeof value["apr"] === "number" &&
    Array.isArray(value["pnls"]) &&
    typeof summary["name"] === "string" &&
    isValidAddress(summary["vaultAddress"]) &&
    isValidAddress(summary["leader"]) &&
    typeof summary["tvl"] === "string" &&
    typeof summary["isClosed"] === "boolean" &&
    isRecord(summary["relationship"]) &&
    typeof summary["createTimeMillis"] === "number"
  );
}

function mapPnlRanges(rawRanges: unknown): VaultStatsRow["pnls"] {
  if (!Array.isArray(rawRanges)) return [];
  return rawRanges.flatMap((range) => {
    if (!Array.isArray(range)) return [];
    const rangeTuple: readonly unknown[] = range;
    const name = rangeTuple[0];
    const values = rangeTuple[1];
    if (name !== "day" && name !== "week" && name !== "month" && name !== "allTime") return [];
    if (!Array.isArray(values) || !values.every((value) => typeof value === "string")) return [];
    return [[name, values] as const];
  });
}

function getRelationshipType(relationship: Record<string, unknown>): string {
  const type = relationship["type"];
  return typeof type === "string" ? type : "normal";
}

export class VaultsStatsRepository {
  private readonly statsUrl: string;

  constructor(deps: VaultsStatsRepositoryDeps) {
    this.statsUrl = deps.statsUrl;
  }

  async listVaultStats(): Promise<readonly VaultStatsRow[]> {
    const response = await fetch(this.statsUrl);
    if (!response.ok) {
      throw new Error(`Failed to fetch vault stats: HTTP ${response.status}`);
    }

    const raw = (await response.json()) as unknown;
    if (!Array.isArray(raw)) {
      throw new Error("Failed to fetch vault stats: invalid response shape");
    }

    return raw.filter(isRawVaultStatsRow).map((row) => ({
      apr: row.apr,
      pnls: mapPnlRanges(row.pnls),
      summary: {
        name: row.summary.name,
        vaultAddress: row.summary.vaultAddress,
        leader: row.summary.leader,
        tvl: row.summary.tvl,
        isClosed: row.summary.isClosed,
        relationship: { type: getRelationshipType(row.summary.relationship) },
        createTimeMillis: row.summary.createTimeMillis,
      },
    }));
  }
}
