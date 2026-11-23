/**
 * Leaderboard 读 runtime 的纯装配（ADR-0135）：两份公开 stats（榜单 + vaults 辅助排除集）的读口。
 * 生产壳无依赖可注（stats endpoint 公开、不经 HL InfoClient）；测试经 `/testing` 换替身读口。
 */
import type { Network } from "@sigla/shared-kernel";

import type { LeaderboardRow } from "../../domain/LeaderboardRow";
import type { LeaderboardVaultSummary } from "../../domain/LeaderboardVaultSummary";
import { LeaderboardStatsRepository } from "../../infrastructure/LeaderboardStatsRepository";
import { LeaderboardVaultsStatsRepository } from "../../infrastructure/LeaderboardVaultsStatsRepository";

export interface LeaderboardStatsReader {
  fetch(network: Network, signal?: AbortSignal): Promise<readonly LeaderboardRow[]>;
}

export interface LeaderboardVaultsStatsReader {
  fetch(network: Network, signal?: AbortSignal): Promise<readonly LeaderboardVaultSummary[]>;
}

export interface LeaderboardRuntime {
  readonly stats: LeaderboardStatsReader;
  readonly vaultStats: LeaderboardVaultsStatsReader;
}

/** 目前无壳侧依赖：留空对象以对齐各 context 的 `bindRuntimes` 装配表。 */
export type LeaderboardRuntimeDeps = Readonly<Record<never, never>>;

export function createLeaderboardRuntime(_deps: LeaderboardRuntimeDeps = {}): LeaderboardRuntime {
  return {
    stats: new LeaderboardStatsRepository(),
    vaultStats: new LeaderboardVaultsStatsRepository(),
  };
}
