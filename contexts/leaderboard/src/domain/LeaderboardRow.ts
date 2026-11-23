import type BigNumber from "bignumber.js";

import type { Address } from "@sigla/shared-kernel";

import type { LeaderboardWindow } from "./LeaderboardWindow";

export interface LeaderboardPerformance {
  readonly pnl: BigNumber;
  readonly roi: BigNumber;
  readonly volume: BigNumber;
}

interface LeaderboardRowFields {
  readonly sourceIndex: number;
  readonly address: Address;
  readonly displayName: string | null;
  readonly accountValue: BigNumber;
  readonly performances: Readonly<Record<LeaderboardWindow, LeaderboardPerformance>>;
}

export class LeaderboardRow {
  readonly sourceIndex: number;
  readonly address: Address;
  readonly displayName: string | null;
  readonly accountValue: BigNumber;
  readonly performances: Readonly<Record<LeaderboardWindow, LeaderboardPerformance>>;

  constructor(fields: LeaderboardRowFields) {
    this.sourceIndex = fields.sourceIndex;
    this.address = fields.address;
    const displayName = fields.displayName?.trim() ?? "";
    this.displayName = displayName === "" ? null : displayName;
    this.accountValue = fields.accountValue;
    this.performances = fields.performances;
  }

  get traderLabel(): string {
    return this.displayName ?? `${this.address.slice(0, 6)}...${this.address.slice(-4)}`;
  }

  /** 官方语义：地址或 displayName（非 null）不区分大小写包含匹配。`normalizedQuery` 须已 trim + lower-case。 */
  matchesSearch(normalizedQuery: string): boolean {
    return (
      this.address.toLowerCase().includes(normalizedQuery) ||
      (this.displayName?.toLowerCase().includes(normalizedQuery) ?? false)
    );
  }
}
