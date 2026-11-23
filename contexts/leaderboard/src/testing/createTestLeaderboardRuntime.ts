/**
 * 测试用 Leaderboard runtime（ADR-0323 §5）：壳测试不再 `vi.mock("@sigla/leaderboard")`，而是把它绑到
 * `leaderboardRuntimeSlot`，让**真** `useLeaderboard`（React Query owner + 系统账户排除）跑在假 stats 读口上。
 *
 * 只换两份公开 stats 的读口；排除、排名、搜索、分页全走真投影。
 */
import type { Network } from "@sigla/shared-kernel";

import type { LeaderboardRow } from "../domain/LeaderboardRow";
import type { LeaderboardVaultSummary } from "../domain/LeaderboardVaultSummary";
import type { LeaderboardRuntime } from "../headless/providers/leaderboardRuntime";

export interface TestLeaderboardRuntimeOptions {
  /**
   * 榜单行；不给 = 读永远在路上（`useLeaderboard().isPending`）。给函数 = 每次读时现取
   * （测试改源后 `refetchQueries` 即可模拟 stats 更新；返回 undefined 同「永远在路上」）。
   */
  readonly rows?:
    readonly LeaderboardRow[] | (() => readonly LeaderboardRow[] | undefined) | undefined;
  /** 榜单读失败（`useLeaderboard().isError`）；优先于 `rows`。 */
  readonly error?: Error | undefined;
  /** vaults 辅助读（排除集来源）；默认空。 */
  readonly vaults?: readonly LeaderboardVaultSummary[] | undefined;
}

export interface TestLeaderboardRuntime extends LeaderboardRuntime {
  /** 榜单读口的调用记录（断言 Retry 真的重取）。 */
  readonly statsCalls: ReadonlyArray<Network>;
}

export function createTestLeaderboardRuntime(
  options: TestLeaderboardRuntimeOptions = {},
): TestLeaderboardRuntime {
  const statsCalls: Network[] = [];
  return {
    statsCalls,
    stats: {
      fetch: (network) => {
        statsCalls.push(network);
        if (options.error !== undefined) return Promise.reject(options.error);
        const rows = typeof options.rows === "function" ? options.rows() : options.rows;
        if (rows === undefined) return new Promise<never>(() => undefined);
        return Promise.resolve(rows);
      },
    },
    vaultStats: { fetch: () => Promise.resolve(options.vaults ?? []) },
  };
}
