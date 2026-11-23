/**
 * Earn 概览的 staking 读模型 hook：订阅本 context 的 summary / rewards，返回算好的加数；公式留在 application / domain
 * （ADR-0009）。纯投影（余额四段 / 行 / 页头 / 账户汇总）见 `application/stakingBalanceViews`。
 */
import type BigNumber from "bignumber.js";

import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

import { totalStakingAccountHype } from "../../application/stakingBalances";
import { totalDelegationRewardsHype } from "../../domain/stakingRewardTotals";
import { useStakingRewards, useStakingSummary } from "../hooks/useStakingOverview";

/**
 * Earn 概览的两个 staking 加数：账户内 HYPE 总额（已委托 + 闲置 + 7 天队列）与累计收益；各自未到 ⇒ undefined。
 */
export function useStakingEarnTotals(
  user: Address | undefined,
  demand: MarketDataDemand,
): { readonly stakingHype: BigNumber | undefined; readonly rewardsHype: BigNumber | undefined } {
  const summary = useStakingSummary(user, demand);
  const rewards = useStakingRewards(user, demand);
  return {
    stakingHype: summary.data === undefined ? undefined : totalStakingAccountHype(summary.data),
    rewardsHype: rewards.data === undefined ? undefined : totalDelegationRewardsHype(rewards.data),
  };
}
