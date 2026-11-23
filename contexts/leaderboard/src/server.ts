// @sigla/leaderboard —— 服务端门（ADR-0049）：`apps/server` / `apps/bot` 读全局榜单时只走这里。
//
// 本门只开只读投影与 ACL 解码，不含 React / hooks / 壳注入的偏好存储。
// 交易员搜索（ADR-0251）在 apps/server 聚合：本 context 提供榜单解码与系统账户排除，不复制一份 wire。
export { LeaderboardRow } from "./domain/LeaderboardRow";
export type { LeaderboardPerformance } from "./domain/LeaderboardRow";
export { LEADERBOARD_WINDOWS, type LeaderboardWindow } from "./domain/LeaderboardWindow";
export { LeaderboardVaultSummary } from "./domain/LeaderboardVaultSummary";
export {
  excludeLeaderboardSystemAccounts,
  leaderboardExcludedAddresses,
} from "./application/excludeLeaderboardSystemAccounts";
export {
  LeaderboardStatsRepository,
  leaderboardStatsUrl,
} from "./infrastructure/LeaderboardStatsRepository";
export { parseLeaderboardStats } from "./infrastructure/parseLeaderboardStats";
export {
  LeaderboardVaultsStatsRepository,
  leaderboardVaultsStatsUrl,
} from "./infrastructure/LeaderboardVaultsStatsRepository";
export { parseLeaderboardVaultsStats } from "./infrastructure/parseLeaderboardVaultsStats";
