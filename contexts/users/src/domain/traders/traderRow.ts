// 交易员行的读模型（ADR-0251）：server 的搜索结果 / 推荐 → 壳只渲染的展示字段。
// 隐私规则只在这里判一次：Sigla 用户仅在公开交易表现（`walletAddress`）时露出地址与 30D PnL，
// 未公开只给粉丝数、不出任何交易数字；匿名地址来自 Leaderboard 快照。
import type { TraderRecommendationRow, TraderSearchRow, UserAvatar } from "../user.types";
import { shortTraderAddress } from "./traderDiscovery";

export interface TraderRow {
  readonly userId: string | null;
  /** 可展示 / 可打开的完整地址；未公开交易表现的 Sigla 用户为 null。 */
  readonly address: string | null;
  readonly label: string;
  readonly username: string | null;
  /** 公开交易表现时才有的地址（小写）；用于拼副行。 */
  readonly walletAddress: string | null;
  readonly leaderboardName: string | null;
  readonly avatar: UserAvatar | null;
  /** Sigla 用户未公开交易表现时给粉丝数；其余为 null。 */
  readonly followerCount: number | null;
  /** 30D PnL（十进制字符串）；没上榜 / 未公开为 null。 */
  readonly pnl: string | null;
  /** 30D ROI（比例，0.124 = +12.4%）；只有推荐行有。 */
  readonly roi: string | null;
  /** 账户价值（十进制字符串）；只有地址直达卡有。 */
  readonly accountValue: string | null;
}

function labelOf(
  user: TraderSearchRow["user"],
  leaderboardName: string | null,
  address: string | null,
): string {
  if (user === null) return leaderboardName ?? shortTraderAddress(address);
  return user.displayName ?? user.username;
}

/** server 交易员搜索的一行。 */
export function traderRowOfSearch(row: TraderSearchRow): TraderRow {
  const user = row.user;
  const walletAddress = user?.walletAddress ?? null;
  // 未公开交易表现的用户：server 不给地址，也不拿榜单地址回填（ADR-0247 / 0251）。
  const address = walletAddress ?? (user === null ? row.address : null);
  const hasPublicAddress = address !== null;
  return {
    userId: user?.userId ?? null,
    address,
    label: labelOf(user, row.leaderboardName, address),
    username: user?.username ?? null,
    walletAddress,
    leaderboardName: row.leaderboardName,
    avatar: user?.avatar ?? null,
    followerCount: user !== null && walletAddress === null ? user.followerCount : null,
    pnl: hasPublicAddress ? row.monthPnl : null,
    roi: null,
    accountValue: hasPublicAddress ? row.accountValue : null,
  };
}

/** 搜索空态 Top traders · 30D 的一行。 */
export function traderRowOfRecommendation(row: TraderRecommendationRow): TraderRow {
  const user = row.user;
  const walletAddress = user?.walletAddress ?? null;
  // 未公开交易表现的 Sigla 用户不从榜单回填地址（与搜索行同一隐私规则）。
  const address = walletAddress ?? (user === null ? row.address : null);
  return {
    userId: user?.userId ?? null,
    address,
    label: labelOf(user, row.leaderboardName, address),
    username: user?.username ?? null,
    walletAddress,
    leaderboardName: row.leaderboardName,
    avatar: user?.avatar ?? null,
    followerCount: user !== null && walletAddress === null ? user.followerCount : null,
    pnl: row.monthPnl,
    roi: row.monthRoi,
    accountValue: null,
  };
}
