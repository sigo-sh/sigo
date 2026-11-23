import { queryOptions, useQuery } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import { isAbortError, type Network } from "@sigla/shared-kernel";

import {
  excludeLeaderboardSystemAccounts,
  leaderboardExcludedAddresses,
} from "../../application/excludeLeaderboardSystemAccounts";
import type {
  LeaderboardStatsReader,
  LeaderboardVaultsStatsReader,
} from "../providers/leaderboardRuntime";
import { useLeaderboardRuntime } from "../providers/leaderboardRuntimeSlot";

export function leaderboardQueryOptions(
  network: Network,
  statsRepository: LeaderboardStatsReader,
  vaultStatsRepository: LeaderboardVaultsStatsReader,
) {
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- repository 是可注入 seam，不是 cache identity；network 才决定 payload。
  return queryOptions({
    queryKey: ["leaderboard", network] as const,
    queryFn: async ({ signal }) => {
      const [rows, vaults] = await Promise.all([
        statsRepository.fetch(network, signal),
        vaultStatsRepository.fetch(network, signal).catch((error: unknown) => {
          if (isAbortError(error)) throw error;
          // vault 辅助读失败不挡整页；静态协议地址仍然排除，有意偏离官方的全丢回退。
          return [];
        }),
      ]);
      return excludeLeaderboardSystemAccounts(rows, leaderboardExcludedAddresses(vaults, network));
    },
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
}

export function useLeaderboard() {
  const network = useCurrentNetwork();
  const runtime = useLeaderboardRuntime();
  return useQuery(leaderboardQueryOptions(network, runtime.stats, runtime.vaultStats));
}
