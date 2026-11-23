// 交易员搜索聚合（ADR-0251）：Sigla 用户 + HL Leaderboard 在 server 合并成一份结果，隐私过滤只在这里做一次。
//
// 规则：
//   · 查询至少 2 个字符；完整 0x 地址走直达（永远给一张卡），不走前缀搜索；
//   · Sigla 用户按用户名 / 公开昵称前缀匹配，只含「可被发现 + 已命名 + 未注销」（D1 查询负责）；
//   · 用户的地址只在公开交易表现时出现；关闭时连榜单金额一起不返回，行右侧只能显示粉丝数；
//   · 同地址同时命中用户与榜单合并为一条；榜单行没有 Sigla 身份时只暴露公开地址与榜单名；
//   · 榜单读失败时降级为只返回 Sigla 用户，不让搜索整体失败。
import type { LeaderboardRow } from "@sigla/leaderboard/server";
import { TRADER_SEARCH_MIN_QUERY_LENGTH, type SearchIntent } from "@sigla/unified-search";
import {
  UserError,
  type TraderSearchCandidate,
  type TraderSearchRow,
  type TraderSearchUser,
} from "@sigla/users/server";

/** server 一次最多返回多少条；客户端文本档只露 3 条，其余靠 See all 展开。 */
export const TRADER_SEARCH_LIMIT = 20;

export interface TraderSearchDeps {
  searchUsers(query: string, limit: number): Promise<readonly TraderSearchCandidate[]>;
  findUserByAddress(address: string): Promise<TraderSearchUser | null>;
  /** 这批地址里属于 `discoverable = 0` 的已命名用户：榜单命中也要从搜索结果里去掉。 */
  findIndiscoverableAddresses(addresses: readonly string[]): Promise<ReadonlySet<string>>;
  readLeaderboard(): Promise<readonly LeaderboardRow[] | null>;
}

export interface TraderSearchResult {
  readonly items: readonly TraderSearchRow[];
}

export async function searchTraders(
  intent: SearchIntent,
  deps: TraderSearchDeps,
): Promise<TraderSearchResult> {
  const query = queryOf(intent);
  if (intent.kind === "address") {
    const [user, leaderboard] = await Promise.all([
      deps.findUserByAddress(intent.address),
      deps.readLeaderboard(),
    ]);
    return {
      items: [
        rowFor({
          address: intent.address,
          user,
          leaderboardEntry: indexLeaderboard(leaderboard ?? []).get(intent.address),
        }),
      ],
    };
  }

  const [users, leaderboard] = await Promise.all([
    deps.searchUsers(query, TRADER_SEARCH_LIMIT),
    deps.readLeaderboard(),
  ]);
  const byAddress = indexLeaderboard(leaderboard ?? []);

  const used = new Set<string>();
  const userRows = users.map(({ user, address: candidateAddress }) => {
    used.add(candidateAddress);
    return rowFor({
      address: user.walletAddress ?? null,
      user,
      leaderboardEntry:
        user.walletAddress === undefined ? undefined : byAddress.get(user.walletAddress),
    });
  });
  const leaderboardCandidates = (leaderboard ?? []).filter((entry) => {
    const name = entry.displayName;
    return (
      name !== null &&
      name.toLowerCase().startsWith(query) &&
      !used.has(entry.address.toLowerCase())
    );
  });
  // discoverable=0 的用户不能从榜单名绕回搜索：他们的地址即使在榜上也不出匿名行。
  const hidden = await deps.findIndiscoverableAddresses(
    leaderboardCandidates.map((entry) => entry.address),
  );
  const leaderboardRows = leaderboardCandidates
    .filter((entry) => !hidden.has(entry.address.toLowerCase()))
    .map((entry) =>
      rowFor({ address: entry.address.toLowerCase(), user: null, leaderboardEntry: entry }),
    );

  return {
    items: [...userRows, ...leaderboardRows]
      .sort((left, right) => compareRows(left, right, query, byAddress))
      .slice(0, TRADER_SEARCH_LIMIT),
  };
}

function queryOf(intent: SearchIntent): string {
  if (intent.kind === "empty") throw new UserError("VALIDATION_ERROR");
  const query = (intent.kind === "address" ? intent.address : intent.query).trim().toLowerCase();
  if (intent.kind !== "address" && query.length < TRADER_SEARCH_MIN_QUERY_LENGTH)
    throw new UserError("VALIDATION_ERROR");
  return query;
}

function indexLeaderboard(rows: readonly LeaderboardRow[]): Map<string, LeaderboardRow> {
  return new Map(rows.map((row) => [row.address.toLowerCase(), row]));
}

function rowFor({
  address,
  user,
  leaderboardEntry,
}: {
  readonly address: string | null;
  readonly user: TraderSearchUser | null;
  readonly leaderboardEntry: LeaderboardRow | undefined;
}): TraderSearchRow {
  return {
    address,
    user,
    leaderboardName: leaderboardEntry?.displayName ?? null,
    accountValue: leaderboardEntry === undefined ? null : leaderboardEntry.accountValue.toFixed(),
    monthPnl:
      leaderboardEntry === undefined ? null : leaderboardEntry.performances.month.pnl.toFixed(),
  };
}

/** 精确匹配优先；然后有榜单快照的按榜单名次，其余按粉丝数；最后按展示名稳定排序。 */
function compareRows(
  left: TraderSearchRow,
  right: TraderSearchRow,
  query: string,
  leaderboard: ReadonlyMap<string, LeaderboardRow>,
): number {
  return (
    exactMatchRank(left, query) - exactMatchRank(right, query) ||
    statsRank(left, leaderboard) - statsRank(right, leaderboard) ||
    leaderboardIndex(left, leaderboard) - leaderboardIndex(right, leaderboard) ||
    (right.user?.followerCount ?? 0) - (left.user?.followerCount ?? 0) ||
    labelOf(left).localeCompare(labelOf(right))
  );
}

function exactMatchRank(row: TraderSearchRow, query: string): number {
  return [row.user?.username, row.user?.displayName, row.leaderboardName].some(
    (label) => label?.toLowerCase() === query,
  )
    ? 0
    : 1;
}

function statsRank(row: TraderSearchRow, leaderboard: ReadonlyMap<string, LeaderboardRow>): number {
  return row.address !== null && leaderboard.has(row.address) ? 0 : 1;
}

function leaderboardIndex(
  row: TraderSearchRow,
  leaderboard: ReadonlyMap<string, LeaderboardRow>,
): number {
  if (row.address === null) return Number.MAX_SAFE_INTEGER;
  return leaderboard.get(row.address)?.sourceIndex ?? Number.MAX_SAFE_INTEGER;
}

function labelOf(row: TraderSearchRow): string {
  return (
    row.user?.displayName ??
    row.user?.username ??
    row.leaderboardName ??
    row.address ??
    ""
  ).toLowerCase();
}
