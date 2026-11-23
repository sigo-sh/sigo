import ky, { type KyInstance } from "ky";

import { isAbortError, type Network } from "@sigla/shared-kernel";

import type { LeaderboardRow } from "../domain/LeaderboardRow";
import { leaderboardStatsDataUrl } from "./leaderboardStatsDataUrl";
import { parseLeaderboardStats } from "./parseLeaderboardStats";

const UNAVAILABLE_MESSAGE = "Leaderboard data is unavailable";
const statsClient = ky.create({ retry: 0 });

export function leaderboardStatsUrl(network: Network): string {
  return leaderboardStatsDataUrl(network, "leaderboard");
}

export class LeaderboardStatsRepository {
  private readonly client: Pick<KyInstance, "get">;

  constructor(client: Pick<KyInstance, "get"> = statsClient) {
    this.client = client;
  }

  async fetch(network: Network, signal?: AbortSignal): Promise<readonly LeaderboardRow[]> {
    try {
      const response = this.client.get(
        leaderboardStatsUrl(network),
        signal ? { signal } : undefined,
      );
      return parseLeaderboardStats(await response.json<unknown>());
    } catch (error) {
      // 认 abort 只看 name：Hermes 没有 `DOMException` 全局，`instanceof` 当场 ReferenceError。
      if (isAbortError(error)) throw error;
      throw new Error(UNAVAILABLE_MESSAGE, { cause: error });
    }
  }
}
