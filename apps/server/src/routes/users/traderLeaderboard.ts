// 交易员搜索的 Leaderboard 读面（ADR-0251）：server 按网络缓存 HL stats 榜单，经 leaderboard context
// 的 ACL 解码与系统账户排除，不在 server 另写一份 wire。榜单是公开只读快照，不构成金融状态权威（ADR-0083）。
import {
  excludeLeaderboardSystemAccounts,
  leaderboardExcludedAddresses,
  LeaderboardStatsRepository,
  LeaderboardVaultsStatsRepository,
  type LeaderboardRow,
} from "@sigla/leaderboard/server";
import type { Network } from "@sigla/shared-kernel/server";

/** 榜单 TTL：榜单变化以小时计，5 分钟足以让搜索不重复打 HL，又不会长期展示陈旧名次。 */
export const TRADER_LEADERBOARD_TTL_MS = 5 * 60_000;

export interface TraderLeaderboardCache {
  /** 成功读到的榜单；上游失败返回 `null`（调用方降级为只搜 Sigla 用户）。 */
  read(network: Network, nowMs: number): Promise<readonly LeaderboardRow[] | null>;
}

export function createTraderLeaderboardCache(
  load: (network: Network) => Promise<readonly LeaderboardRow[]>,
  ttlMs = TRADER_LEADERBOARD_TTL_MS,
): TraderLeaderboardCache {
  const entries = new Map<
    Network,
    { readonly expiresAt: number; readonly rows: readonly LeaderboardRow[] }
  >();
  return {
    async read(network, nowMs) {
      const cached = entries.get(network);
      if (cached !== undefined && cached.expiresAt > nowMs) return cached.rows;
      try {
        const rows = await load(network);
        entries.set(network, { expiresAt: nowMs + ttlMs, rows });
        return rows;
      } catch {
        // 榜单读失败不阻断找人：Sigla 用户仍可被搜到，榜单相关字段留空。
        return null;
      }
    },
  };
}

const statsRepository = new LeaderboardStatsRepository();
const vaultsRepository = new LeaderboardVaultsStatsRepository();

async function loadLeaderboard(network: Network): Promise<readonly LeaderboardRow[]> {
  const [rows, vaults] = await Promise.all([
    statsRepository.fetch(network),
    // vault 辅助读失败只降级动态排除，静态系统账户仍然排除（与两壳 useLeaderboard 同一策略）。
    vaultsRepository.fetch(network).catch(() => []),
  ]);
  return excludeLeaderboardSystemAccounts(rows, leaderboardExcludedAddresses(vaults, network));
}

const cache = createTraderLeaderboardCache(loadLeaderboard);

export function readTraderLeaderboard(
  network: Network,
  nowMs: number,
): Promise<readonly LeaderboardRow[] | null> {
  return cache.read(network, nowMs);
}
