// @sigla/staking — Staking context。Published Language 见 ./CONTEXT.md、决策见 ADR-0107。
// 出口纪律(ADR-0049 / ADR-0323 §5)：`.` 门只出类型、`use*` hook、`*Provider` 与 runtime 装配
// (零 web UI 栈),React 只进 `headless/`;两壳直接消费,无渲染器 JSX 故无 web.ts。
// 跨 context 内核消费走 `/server`,测试摆设走 `/testing`。

// ── headless hooks ────────────────────────────────────────────────────────────
export { useValidators } from "./headless/hooks/useValidators";
export { StakingRuntimeProvider } from "./headless/providers/StakingRuntimeProvider";
export { createStakingRuntime } from "./headless/providers/stakingRuntime";
export type {
  StakingExchangeFactory,
  StakingRuntime,
  StakingRuntimeDeps,
} from "./headless/providers/stakingRuntime";
export { stakingRuntimeSlot } from "./headless/providers/stakingRuntimeSlot";
export {
  useRefreshStakingOverview,
  useStakingOverview,
  useStakingRewards,
  useStakingSummary,
} from "./headless/hooks/useStakingOverview";
export type { StakingOverview } from "./application/stakingReadProjection";
export { useStakingTransfer, useTokenDelegate } from "./headless/hooks/useStakingWrites";
export { useStakingLink } from "./headless/hooks/useStakingLink";
export type { StakingLinkController, UseStakingLinkInput } from "./headless/hooks/useStakingLink";
export {
  bindStakingPreferenceStorage,
  useStakingActionSort,
  useStakingRewardSort,
  useStakingValidatorSort,
  type StakingPreferenceStorage,
} from "./headless/stores/stakingOrderingPreference";

// ── headless 读模型：壳拿算好的行 / 余额 / 表单态，公式留 application / domain(ADR-0009) ──
export {
  useStakingActionTable,
  useStakingRewardTable,
  useStakingValidatorTable,
} from "./headless/read-models/useStakingTables";
export type {
  StakingActionDisplayRow,
  StakingCsvExport,
  StakingRewardDisplayRow,
  StakingValidatorDisplayRow,
} from "./headless/read-models/useStakingTables";
export { useStakingEarnTotals } from "./headless/read-models/useStakingBalances";
// 余额 / 页头 / 表单的纯投影走 `/shell`（入参含壳注入的跨 context 量与本地表单态），这里只留类型。
export type {
  StakingAmountInput,
  StakingValidatorOptionView,
} from "./application/stakingFormViews";

// ── 类型 ──────────────────────────────────────────────────────────────────────
export type { ValidatorRow } from "./application/stakingRows";
export type { ValidatorOption } from "./application/validatorOptions";
export type {
  StakingBalanceRow,
  StakingBalanceRowKey,
  StakingBalanceRowsOptions,
  StakingBalances,
  StakingBalancesInput,
} from "./application/stakingBalances";
export type {
  ActionSort,
  ActionSortKey,
  RewardSort,
  RewardSortKey,
  SortDirection,
  TableSort,
  ValidatorSort,
  ValidatorSortKey,
} from "./application/stakingSort";
export type { StakingOrderingPreference } from "./infrastructure/stakingOrderingPreferenceWire";
export type { ValidatorStatus } from "./domain/validatorStatus";
export type {
  Delegation,
  StakingAction,
  StakingActionKind,
  StakingRewardEntry,
  StakingSummary,
  StakingTransferIntent,
  StatsBucket,
  TokenDelegateIntent,
  Validator,
  ValidatorStats,
} from "./domain/Staking";
export type { StakingLinkPeerIssue, StakingLinkRole, StakingLinkState } from "./domain/stakingLink";
export type { StakingAmountIssue } from "./domain/stakingWei";
