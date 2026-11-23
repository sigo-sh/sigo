import type { Address } from "@sigla/shared-kernel";

import type {
  Delegation,
  StakingAction,
  StakingRewardEntry,
  StakingSummary,
  Validator,
} from "../domain/Staking";
import {
  mapDelegations,
  mapStakingActions,
  mapStakingRewards,
  mapStakingSummary,
  mapValidators,
  type RawDelegation,
  type RawDelegatorHistoryEntry,
  type RawDelegatorReward,
  type RawDelegatorSummary,
  type RawValidatorSummary,
} from "./stakingMappers";

export interface ValidatorSummaryReader {
  getValidatorSummaries(): Promise<readonly RawValidatorSummary[]>;
}

export interface StakingOverviewReader {
  getDelegatorSummary(user: Address): Promise<RawDelegatorSummary>;
  getDelegations(user: Address): Promise<readonly RawDelegation[]>;
  getDelegatorRewards(user: Address): Promise<readonly RawDelegatorReward[]>;
  getDelegatorHistory(user: Address): Promise<readonly RawDelegatorHistoryEntry[]>;
}

export interface StakingOverview {
  readonly summary: StakingSummary;
  readonly delegations: Delegation[];
  /** delegatorRewards 明细（两种 source 都在，展示由壳决定）。 */
  readonly rewards: StakingRewardEntry[];
  /** delegatorHistory 投影（含 7 天队列配对结果）。 */
  readonly actions: StakingAction[];
}

export async function loadValidators(reader: ValidatorSummaryReader): Promise<Validator[]> {
  return mapValidators(await reader.getValidatorSummaries());
}

/** 只读 delegatorSummary（权益汇总只要这一份，不必连带 delegations / rewards / history 三个请求）。 */
export async function loadStakingSummary(
  reader: Pick<StakingOverviewReader, "getDelegatorSummary">,
  user: Address,
): Promise<StakingSummary> {
  return mapStakingSummary(await reader.getDelegatorSummary(user));
}

export async function loadStakingOverview(
  reader: StakingOverviewReader,
  user: Address,
): Promise<StakingOverview> {
  const [summary, delegations, rewards, history] = await Promise.all([
    reader.getDelegatorSummary(user),
    reader.getDelegations(user),
    reader.getDelegatorRewards(user),
    reader.getDelegatorHistory(user),
  ]);
  return {
    summary: mapStakingSummary(summary),
    delegations: mapDelegations(delegations),
    rewards: mapStakingRewards(rewards),
    actions: mapStakingActions(history),
  };
}
