/** @sigla/vaults/testing —— Vaults context 测试摆设（ADR-0323 §5）：生产代码只经包根 hook 与 `/shell` 纯投影。 */

// —— 壳测试的 fake runtime：绑到 `vaultsRuntimeSlot`，真 hook 跑假数据 ——
export {
  createTestVaultsRuntime,
  testRawVaultDetail,
  testVaultStatsRow,
} from "./testing/createTestVaultsRuntime";
export type {
  TestVaultsActivity,
  TestVaultsRead,
  TestVaultsRuntime,
  TestVaultsRuntimeOptions,
} from "./testing/createTestVaultsRuntime";

// —— 偏好持久化键：壳测试预置 / 断言 storage 用（生产键名不出 context）——
export {
  VAULT_FILTER_STORAGE_KEY,
  VAULT_RANGE_STORAGE_KEY,
  VAULT_SORT_STORAGE_KEY,
} from "./headless/stores/vaultPreferenceKeys";

// —— 行模型摆设：直接喂只读表组件 ——
export { projectVaultDepositors } from "./application/vaultDepositors";
export { formatVaultLedgerUsdc } from "./application/vaultLedgerUpdates";
