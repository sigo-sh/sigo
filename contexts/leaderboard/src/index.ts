// @sigla/leaderboard —— 两壳消费面（ADR-0049 / ADR-0323 §5）：`.` 门只出类型、`use*` hook、Provider 与壳装配
// （`createLeaderboardRuntime` / `leaderboardRuntimeSlot` / `bind*`）。投影公式留 application / domain，取数的
// 读模型 hook 在此、纯投影与枚举常量经 `/shell` 交给壳；金额 / ROI / 色调格式化已下沉 kernel。Worker 壳走 `/server`，测试摆设走 `/testing`。
export type {
  LeaderboardOrdering,
  LeaderboardSortKey,
  RankedLeaderboardRow,
  SortDirection,
} from "./application/projectLeaderboardOrdering";
export type {
  LeaderboardPageSize,
  LeaderboardPagination,
} from "./application/projectLeaderboardPagination";
export type { WindowedLeaderboardRow } from "./application/projectLeaderboardWindow";
export type { LeaderboardRow, LeaderboardPerformance } from "./domain/LeaderboardRow";
export type { LeaderboardVaultSummary } from "./domain/LeaderboardVaultSummary";
export type { LeaderboardWindow, LeaderboardWindowLabel } from "./domain/LeaderboardWindow";
export { useLeaderboard } from "./headless/hooks/useLeaderboard";
export { useLeaderboardTraderRank } from "./headless/hooks/useLeaderboardTraderRank";
export { createLeaderboardRuntime } from "./headless/providers/leaderboardRuntime";
export type {
  LeaderboardRuntime,
  LeaderboardRuntimeDeps,
  LeaderboardStatsReader,
  LeaderboardVaultsStatsReader,
} from "./headless/providers/leaderboardRuntime";
export {
  LeaderboardRuntimeProvider,
  leaderboardRuntimeSlot,
  useLeaderboardRuntime,
} from "./headless/providers/leaderboardRuntimeSlot";
export {
  bindLeaderboardPreferenceStorage,
  useLeaderboardOrdering,
  useLeaderboardWindow,
  type LeaderboardPreferenceStorage,
} from "./headless/stores/leaderboardPreferences";
