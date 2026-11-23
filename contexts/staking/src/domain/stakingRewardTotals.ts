import type BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

import type { StakingRewardEntry } from "./Staking";

/**
 * 累计用户收益（HYPE）= 只算 `source === "delegation"`。
 * `commission` 是 validator 抽成，不是该用户赚到的（展示用户收益时滤掉）。
 */
export function totalDelegationRewardsHype(rewards: readonly StakingRewardEntry[]): BigNumber {
  return rewards
    .filter((reward) => reward.source === "delegation")
    .reduce((sum, reward) => sum.plus(safeBN(reward.amountHype)), safeBN(0));
}
