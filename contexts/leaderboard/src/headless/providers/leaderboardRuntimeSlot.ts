import { createRuntimeProvider, createRuntimeSlot, useRuntime } from "@sigla/runtime-registry";

import { createLeaderboardRuntime, type LeaderboardRuntime } from "./leaderboardRuntime";

export const leaderboardRuntimeSlot = createRuntimeSlot<LeaderboardRuntime>("leaderboard");

export function useLeaderboardRuntime(): LeaderboardRuntime {
  return useRuntime(leaderboardRuntimeSlot);
}

/**
 * 只喂 leaderboard 一个 slot 的单点注入门（测试与局部装配用）。
 * 生产壳一把喂满所有 context，走 `RuntimeRegistryProvider` + `bindRuntimes`，不逐个套这层。
 */
export const LeaderboardRuntimeProvider = createRuntimeProvider(
  leaderboardRuntimeSlot,
  createLeaderboardRuntime,
);
