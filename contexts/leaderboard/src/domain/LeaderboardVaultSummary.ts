import type { Address } from "@sigla/shared-kernel";

interface LeaderboardVaultSummaryFields {
  readonly address: Address;
  readonly name: string;
  readonly relationshipType: string;
}

export class LeaderboardVaultSummary {
  readonly address: Address;
  readonly name: string;
  readonly relationshipType: string;

  constructor(fields: LeaderboardVaultSummaryFields) {
    this.address = fields.address;
    this.name = fields.name;
    this.relationshipType = fields.relationshipType;
  }

  get isProtocolVault(): boolean {
    return (
      this.relationshipType === "child" ||
      this.name === "Liquidator" ||
      this.name === "Hyperliquidity Provider (HLP)"
    );
  }
}
