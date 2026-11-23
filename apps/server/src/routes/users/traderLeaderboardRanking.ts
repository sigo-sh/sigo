// Bot 的 Leaderboard 读面（SIGLA-2109）：在 server 的榜单缓存上按窗口 / 指标排序，叠加 Sigla 公开身份。
// 隐私规则只走 users 的批量反查（`discoverable = 0` 整行不出、`show_trading_stats = 0` 不给身份），本文件不复制。
// 金额比较全程 BigNumber（ADR-0083：榜单是公开快照，不造金融状态权威）。
import type { LeaderboardRow } from "@sigla/leaderboard/server";
import type {
  TraderAddressLookup,
  TraderLeaderboardEntry,
  TraderLeaderboardQuery,
} from "@sigla/users/server";

/** 身份反查的候选窗口：先按指标取前 N 再查 D1，避免为整张榜单（几万行）逐地址反查。 */
export const TRADER_LEADERBOARD_CANDIDATE_LIMIT = 100;
/** Bot 一轮最多要多少条（工具入参上限；留足一次回答的行数）。 */
export const TRADER_LEADERBOARD_MAX_LIMIT = 20;

export interface TraderLeaderboardRankingDeps {
  readLeaderboard(): Promise<readonly LeaderboardRow[] | null>;
  lookupAddresses(addresses: readonly string[]): Promise<TraderAddressLookup>;
}

/** 按窗口指标排序的榜单（工具 / 卡片的领域顺序）；上游读失败返回 null。 */
export async function rankLeaderboardTraders(
  query: TraderLeaderboardQuery,
  deps: TraderLeaderboardRankingDeps,
): Promise<readonly TraderLeaderboardEntry[] | null> {
  const limit = limitOf(query.limit);
  const rows = await deps.readLeaderboard();
  if (rows === null) return null;

  const ranked = [...rows].sort(compareBy(query)).slice(0, TRADER_LEADERBOARD_CANDIDATE_LIMIT);
  const lookup = await deps.lookupAddresses(ranked.map((row) => row.address));

  return ranked
    .filter((row) => !lookup.hidden.has(row.address.toLowerCase()))
    .slice(0, limit)
    .map((row) => entryOf(row, query, lookup));
}

function limitOf(limit: number): number {
  if (!Number.isInteger(limit) || limit < 1 || limit > TRADER_LEADERBOARD_MAX_LIMIT) {
    throw new Error("invalid leaderboard limit");
  }
  return limit;
}

function compareBy(query: TraderLeaderboardQuery) {
  return (left: LeaderboardRow, right: LeaderboardRow): number =>
    right.performances[query.window][query.metric].comparedTo(
      left.performances[query.window][query.metric],
    ) ||
    // 同值按榜单原始名次，保证同一份快照每次排序一致。
    left.sourceIndex - right.sourceIndex;
}

function entryOf(
  row: LeaderboardRow,
  query: TraderLeaderboardQuery,
  lookup: TraderAddressLookup,
): TraderLeaderboardEntry {
  const address = row.address.toLowerCase();
  const performance = row.performances[query.window];
  return {
    address,
    leaderboardName: row.displayName,
    user: lookup.users.get(address) ?? null,
    pnl: performance.pnl.toFixed(),
    roi: performance.roi.toFixed(),
    volume: performance.volume.toFixed(),
    accountValue: row.accountValue.toFixed(),
  };
}
