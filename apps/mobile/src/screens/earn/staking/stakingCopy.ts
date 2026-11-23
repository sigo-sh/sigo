// Explore › Staking 的枚举 → 文案（统计窗口 / 三张表的排序列 / 验证人状态 / 动作名 / reward 来源 /
// Staking Balance 行 / 写动作金额校验原因）。词表取自 web `pages/staking`（ValidatorTable / RewardHistoryTable /
// ActionHistoryTable / StakingBalanceRows / StakingAmountField）；枚举本身归 `@sigla/staking` 包根。
import { useLingui } from "@lingui/react/macro";

import type {
  ActionSortKey,
  RewardSortKey,
  StakingAction,
  StakingAmountIssue,
  StakingBalanceRowKey,
  StakingRewardEntry,
  StatsBucket,
  ValidatorSortKey,
  ValidatorStatus,
} from "@sigla/staking";

/**
 * 移动端排序入口的列序（稿 `SK_SORTS` 的顺序 + web 独有的 Description 列垫底）。
 * Your Stake 只对已登录可选——web 访客隐藏该列，排序键也跟着不存在。
 */
export const STAKING_VALIDATOR_SORT_KEYS = [
  "status",
  "stake",
  "yourStake",
  "apr",
  "uptime",
  "commission",
  "name",
  "description",
] as const satisfies readonly ValidatorSortKey[];

export const STAKING_REWARD_SORT_KEYS = [
  "time",
  "source",
  "amount",
] as const satisfies readonly RewardSortKey[];

export const STAKING_ACTION_SORT_KEYS = [
  "time",
  "action",
  "validator",
  "amount",
] as const satisfies readonly ActionSortKey[];

/** 全部窗口都给文案（`StatsBucket` 含 allTime；可选档以包根 `SELECTABLE_STATS_BUCKETS` 为准）。 */
export function useStakingBucketLabels(): Record<StatsBucket, string> {
  const { t } = useLingui();
  return { day: t`24h`, week: t`7D`, month: t`30D`, allTime: t`All` };
}

export function useValidatorSortLabels(): Record<ValidatorSortKey, string> {
  const { t } = useLingui();
  return {
    name: t`Name`,
    description: t`Description`,
    stake: t`Stake`,
    yourStake: t`Your Stake`,
    uptime: t({ message: "Uptime", context: "validator-uptime" }),
    apr: t`Est. APR`,
    status: t`Status`,
    commission: t`Commission`,
  };
}

export function useRewardSortLabels(): Record<RewardSortKey, string> {
  const { t } = useLingui();
  return { time: t`Time`, source: t`Source`, amount: t`Amount` };
}

export function useActionSortLabels(): Record<ActionSortKey, string> {
  const { t } = useLingui();
  return { time: t`Time`, action: t`Action`, validator: t`Validator`, amount: t`Amount Change` };
}

export function useValidatorStatusLabels(): Record<ValidatorStatus, string> {
  const { t } = useLingui();
  return { active: t`Active`, inactive: t`Inactive`, offline: t`Offline` };
}

export function useRewardSourceLabels(): Record<StakingRewardEntry["source"], string> {
  const { t } = useLingui();
  return { delegation: t`Staking`, commission: t`Commission` };
}

/** 动作名（web `ActionLabel` 同词表；withdrawal 按 phase 分 Initiated / Finalized）。 */
export function useStakingActionLabel(): (action: StakingAction) => string {
  const { t } = useLingui();
  return (action) => {
    switch (action.kind) {
      case "delegate":
        return t`Stake`;
      case "undelegate":
        return t`Unstake`;
      case "deposit":
        return t`Spot to Staking Transfer`;
      case "withdrawal":
        return action.withdrawalPhase === "initiated"
          ? t`Staking to Spot Transfer Initiated`
          : t`Staking to Spot Transfer Finalized`;
    }
  };
}

/** Staking Balance 行名（页头卡与 Transfer / Stake 两个 sheet 共用，行序归包根 `projectStakingBalanceRows`）。 */
export function useStakingBalanceRowLabels(): Record<StakingBalanceRowKey, string> {
  const { t } = useLingui();
  return {
    availableToTransfer: t`Available to Transfer to Staking`,
    availableToStake: t`Available to Stake`,
    totalStaked: t`Total Staked`,
    pendingWithdrawals: t`Pending Transfers to Spot`,
  };
}

/** 写动作金额校验原因（包根 `validateStakingAmount` 的原因码，文案同 web `StakingAmountField`）。 */
export function useStakingAmountIssueLabels(): Record<StakingAmountIssue, string> {
  const { t } = useLingui();
  return {
    empty: t`Enter an amount`,
    nan: t`Enter a valid decimal amount`,
    "non-positive": t`Amount must be greater than zero`,
    "below-minimum": t`Amount is below the smallest protocol unit (1e-8 HYPE)`,
    "exceeds-maximum": t`Amount cannot exceed the available balance`,
  };
}
