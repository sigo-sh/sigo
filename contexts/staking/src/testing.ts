/** @sigla/staking/testing —— Staking context 测试摆设（ADR-0323 §5）：壳测试经它摆数据，不 mock 包根。 */

// —— 壳测试的 fake runtime：绑到 `stakingRuntimeSlot`，真 hook 跑假数据 ——
export { createTestStakingRuntime } from "./testing/createTestStakingRuntime";
export type {
  TestStakingOverview,
  TestStakingRuntime,
  TestStakingRuntimeOptions,
  TestStakingSource,
} from "./testing/createTestStakingRuntime";

// —— 测试摆设 re-export ——
/** 偏好持久化键：断言写盘 / 摆预存值用。 */
export { STAKING_ORDERING_STORAGE_KEY } from "./infrastructure/stakingOrderingPreferenceWire";
/** 统计窗口默认值（7D）：断言「默认窗口」用。 */
export { DEFAULT_STATS_BUCKET } from "./domain/Staking";
/** 验证人展示行摆设：给一行投影（`ValidatorRow`）出与 `useStakingValidatorTable` 同口径的展示行。 */
export { toValidatorDisplayRow } from "./headless/read-models/useStakingTables";
/** CSV 断言：壳测试按「包根同一份构建 + 默认排序」算期望内容与文件名。 */
export {
  buildStakingActionCsv,
  buildStakingRewardCsv,
  STAKING_ACTION_CSV_FILE_NAME,
  STAKING_REWARD_CSV_FILE_NAME,
} from "./application/export/stakingCsv";
export {
  DEFAULT_ACTION_SORT,
  DEFAULT_REWARD_SORT,
  sortStakingActions,
  sortStakingRewards,
} from "./application/stakingSort";
