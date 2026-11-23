// Leaderboard 读端口（SIGLA-2109）：tool 用例只认这份语义，实际经 apps/bot 的 server service binding（SessionRpc）
// 读 server 的榜单缓存与隐私过滤；bot 不另写 HL stats 解码、不碰 USER_DB。
import type { ToolNetwork } from "@sigla/agent-tooling";

import type { LeaderboardMetric, LeaderboardWindow } from "../tools/hlLeaderboard";

/** 榜单行里的 Sigla 公开身份（形状与 `@sigla/users` 的 `TraderSearchUser` 同构，context 间零依赖）。 */
export interface HlLeaderboardTraderUser {
  readonly userId: string;
  readonly username: string;
  readonly displayName: string | null;
  readonly avatar:
    | { readonly kind: "preset"; readonly id: "default" }
    | { readonly kind: "upload"; readonly url: string };
}

/** 一条榜单交易员（数值是十进制串）。 */
export interface HlLeaderboardTraderEntry {
  readonly address: string;
  readonly leaderboardName: string | null;
  readonly user: HlLeaderboardTraderUser | null;
  readonly pnl: string;
  readonly roi: string;
  readonly volume: string;
  readonly accountValue: string;
}

export interface HlLeaderboardQuery {
  readonly network: ToolNetwork;
  readonly window: LeaderboardWindow;
  readonly metric: LeaderboardMetric;
  readonly limit: number;
}

export interface HlLeaderboardReader {
  /** 上游榜单读失败返回 `null`（tool 回结构化 `connector_unavailable`），不伪造空榜。 */
  read(query: HlLeaderboardQuery): Promise<readonly HlLeaderboardTraderEntry[] | null>;
}
