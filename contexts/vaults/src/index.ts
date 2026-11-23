// @sigla/vaults — Vaults context。Published Language 见 ./CONTEXT.md。
// 包根 = 两壳消费的 headless 门：类型、`use*` hook、`*Provider`、`create*Runtime` / `*RuntimeSlot` / `bind*`
// （ADR-0323 §5）。公式 / 投影 / 格式化留在 domain / application，纯投影经 `@sigla/vaults/shell` 给壳；
// 测试摆设走 `@sigla/vaults/testing`。
export { useVaultEquities } from "./headless/hooks/useVaultEquities";
export { useVaultDiscovery } from "./headless/hooks/useVaultDiscovery";
export { useVaultDetail } from "./headless/hooks/useVaultDetail";
export { useVaultsAllTimePnl } from "./headless/hooks/useVaultsAllTimePnl";
export {
  useVaultAccountState,
  type VaultAccountStateRead,
} from "./headless/hooks/useVaultAccountState";
export {
  useVaultFundingHistory,
  useVaultOpenOrders,
  useVaultOrderHistory,
  useVaultTradeHistory,
  useVaultTwapActivity,
  type VaultActivityRead,
  type VaultOpenOrdersRead,
  type VaultTwapActivityRead,
} from "./headless/hooks/useVaultAccountActivity";
export { useVaultLedgerUpdates } from "./headless/hooks/useVaultLedgerUpdates";
export { useVaultPersonalPerformance } from "./headless/hooks/useVaultPersonalPerformance";
export { VaultsRuntimeProvider } from "./headless/providers/VaultsRuntimeProvider";
export { createVaultsRuntime } from "./headless/providers/vaultsRuntime";
export type { VaultsRuntime, VaultsRuntimeDeps } from "./headless/providers/vaultsRuntime";
export { vaultsRuntimeSlot } from "./headless/providers/vaultsRuntimeSlot";
export { useVaultTransfer } from "./headless/hooks/useVaultTransfer";
export { useCreateVault } from "./headless/hooks/useCreateVault";
export { useRefreshVaultReads } from "./headless/hooks/useRefreshVaultReads";
export {
  bindVaultsPreferenceStorage,
  type VaultsPreferenceStorage,
} from "./headless/stores/vaultPreferenceStore";
export { useVaultRangePreference } from "./headless/stores/vaultRangePreference";
export {
  useVaultFilterPreference,
  useVaultSortPreference,
} from "./headless/stores/vaultDiscoveryPreferences";
// —— 展示投影的类型（实现经 `@sigla/vaults/shell`）——
export type {
  VaultDiscoveryDisplayRow,
  VaultDiscoveryList,
  VaultDiscoveryListInput,
  VaultDiscoveryOptions,
} from "./application/views/vaultDiscoveryView";
export type {
  VaultDetailRangeSelection,
  VaultDetailView,
  VaultHeroChart,
  VaultRangePerformance,
  VaultSignedText,
} from "./application/views/vaultDetailView";
export type {
  VaultCreationAssessment,
  VaultCreationAssessmentInput,
  VaultCreationRules,
  VaultTransferAmountInput,
  VaultTransferAmountModel,
} from "./application/views/vaultWriteForms";
export type {
  VaultChartScope,
  VaultDetailRange,
  VaultHeroChartInput,
  VaultHeroChartView,
  VaultPerformanceMetric,
} from "./application/vaultDetail";
export type { VaultDepositorRow, VaultDepositorsView } from "./application/vaultDepositors";
export type { VaultLedgerUpdateRow } from "./application/vaultLedgerUpdates";
export type {
  VaultAprTone,
  VaultDiscoveryFilter,
  VaultDiscoveryQuery,
  VaultPagination,
  VaultSort,
  VaultSortDirection,
  VaultSortKey,
  VaultSortState,
} from "./application/vaultDiscovery";
export type {
  Vault,
  VaultDepositorEquity,
  VaultDetail,
  VaultDiscoveryItem,
  VaultFollowerState,
  VaultHistoryPoint,
  VaultKind,
  VaultPersonalPerformance,
  VaultPortfolioRange,
  VaultPortfolioSnapshot,
  VaultRelationship,
  VaultStatus,
  VaultTransferIntent,
} from "./domain/Vault";
export type {
  VaultAccountState,
  VaultCumFunding,
  VaultMarginMode,
  VaultPerpBalance,
  VaultPositionRow,
  VaultSpotBalanceRow,
} from "./domain/VaultAccountState";
export type {
  VaultActiveTwap,
  VaultFill,
  VaultFunding,
  VaultHistoricalOrder,
  VaultOpenOrder,
  VaultTwapHistoryEntry,
} from "./domain/VaultAccountActivity";
export type { VaultLedgerUpdateKind } from "./domain/VaultLedgerUpdate";
export type { VaultTransferAmountIssue } from "./domain/vaultTransferAmount";
export type {
  VaultCreationFundingAssessment,
  VaultCreationFundingIssue,
} from "./domain/vaultCreationFunding";
export type {
  VaultCreationIntent,
  VaultCreationTextField,
  VaultCreationTextAssessment,
} from "./domain/vaultCreation";
export type {
  VaultPerformanceView,
  VaultPersonalPerformanceView,
} from "./domain/calculators/vaultPerformance";
