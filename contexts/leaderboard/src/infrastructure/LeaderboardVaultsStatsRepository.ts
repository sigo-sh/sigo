import ky, { type KyInstance } from "ky";

import { isAbortError, type Network } from "@sigla/shared-kernel";

import type { LeaderboardVaultSummary } from "../domain/LeaderboardVaultSummary";
import { leaderboardStatsDataUrl } from "./leaderboardStatsDataUrl";
import { parseLeaderboardVaultsStats } from "./parseLeaderboardVaultsStats";

const statsClient = ky.create({ retry: 0 });

export function leaderboardVaultsStatsUrl(network: Network): string {
  return leaderboardStatsDataUrl(network, "vaults");
}

export class LeaderboardVaultsStatsRepository {
  private readonly client: Pick<KyInstance, "get">;

  constructor(client: Pick<KyInstance, "get"> = statsClient) {
    this.client = client;
  }

  async fetch(network: Network, signal?: AbortSignal): Promise<readonly LeaderboardVaultSummary[]> {
    try {
      const response = this.client.get(
        leaderboardVaultsStatsUrl(network),
        signal ? { signal } : undefined,
      );
      return parseLeaderboardVaultsStats(await response.json<unknown>());
    } catch (error) {
      if (isAbortError(error)) throw error;
      throw new Error("Leaderboard vaults data is unavailable", { cause: error });
    }
  }
}
