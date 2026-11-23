/** @sigla/leaderboard/testing —— Leaderboard context 测试摆设（ADR-0323 §5）。 */

// —— 壳测试的 fake runtime：绑到 `leaderboardRuntimeSlot`，真 `useLeaderboard` 跑假 stats 读口 ——
export { createTestLeaderboardRuntime } from "./testing/createTestLeaderboardRuntime";
export type {
  TestLeaderboardRuntime,
  TestLeaderboardRuntimeOptions,
} from "./testing/createTestLeaderboardRuntime";

// —— 实体与常量摆设：生产代码只 `import type`，测试经本门构造 / 断言 ——
export { LeaderboardRow } from "./domain/LeaderboardRow";
export { LeaderboardVaultSummary } from "./domain/LeaderboardVaultSummary";
export { DEFAULT_LEADERBOARD_ORDERING } from "./application/projectLeaderboardOrdering";
export { LEADERBOARD_ORDERING_STORAGE_KEY } from "./infrastructure/leaderboardOrderingPreferenceWire";
export { LEADERBOARD_WINDOW_STORAGE_KEY } from "./infrastructure/leaderboardWindowPreferenceWire";

// —— 投影摆设：壳组件测试直接造 hook 产出的行 / 页（生产经 `/shell` 的同名投影）——
export { projectLeaderboardOrdering } from "./application/projectLeaderboardOrdering";
export { projectLeaderboardPagination } from "./application/projectLeaderboardPagination";
export { projectLeaderboardWindow } from "./application/projectLeaderboardWindow";
