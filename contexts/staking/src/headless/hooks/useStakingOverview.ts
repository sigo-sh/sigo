import { useCallback } from "react";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { demandQueryGates, type Address, type MarketDataDemand } from "@sigla/shared-kernel";

import { mapStakingRewards } from "../../application/stakingMappers";
import {
  loadStakingOverview,
  loadStakingSummary,
  type StakingOverview,
} from "../../application/stakingReadProjection";
import type { StakingRewardEntry, StakingSummary } from "../../domain/Staking";
import { useStakingRuntime } from "../providers/stakingRuntimeSlot";

/** 用户态 staking 查询的 query key 前缀;写路径成功后按此失效(壳经 `useRefreshStakingOverview`,不手写 key)。 */
const STAKING_OVERVIEW_QUERY_KEY = ["staking", "overview"] as const;

/**
 * 用户质押概览(delegatorSummary + delegations + rewards + history)。登出不 enable。
 *
 * 官方对这四个用户态查询用的是 `staleTime: 0` —— 写路径落地后要立刻看到新数值,
 * 这里同口径(靠 React Query 的 dedupe 挡住同帧重复请求)。
 */
export function useStakingOverview(
  user: Address | undefined,
  demand: MarketDataDemand,
): UseQueryResult<StakingOverview, Error> {
  const runtime = useStakingRuntime();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与 Provider 同寿；user 才是查询身份
  return useQuery<StakingOverview>({
    queryKey: [...STAKING_OVERVIEW_QUERY_KEY, user],
    queryFn: () => loadStakingOverview(runtime.info, user as Address),
    ...demandQueryGates(demand, !!user),
    staleTime: 0,
  });
}

/**
 * 只读用户 staking 账户汇总(delegatorSummary)——账户总权益等跨 context 汇总消费它,
 * 不必为一个 summary 连带拉 delegations / rewards / history。
 *
 * key 挂在 {@link STAKING_OVERVIEW_QUERY_KEY} 前缀下:staking 写动作的
 * `useRefreshStakingOverview` 一并失效它,写后总权益不会停在旧值。
 */
export function useStakingSummary(
  user: Address | undefined,
  demand: MarketDataDemand,
): UseQueryResult<StakingSummary, Error> {
  const runtime = useStakingRuntime();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与 Provider 同寿；user 才是查询身份
  return useQuery<StakingSummary>({
    queryKey: [...STAKING_OVERVIEW_QUERY_KEY, "summary", user],
    queryFn: () => loadStakingSummary(runtime.info, user as Address),
    ...demandQueryGates(demand, !!user),
    staleTime: 0,
  });
}

/**
 * 只读 delegatorRewards 明细（累计收益汇总消费它，不连带拉 summary / delegations / history）。
 * key 挂在概览前缀下，写动作的 `useRefreshStakingOverview` 一并失效。
 */
export function useStakingRewards(
  user: Address | undefined,
  demand: MarketDataDemand,
): UseQueryResult<StakingRewardEntry[], Error> {
  const runtime = useStakingRuntime();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与 Provider 同寿；user 才是查询身份
  return useQuery<StakingRewardEntry[]>({
    queryKey: [...STAKING_OVERVIEW_QUERY_KEY, "rewards", user],
    queryFn: async () => mapStakingRewards(await runtime.info.getDelegatorRewards(user as Address)),
    ...demandQueryGates(demand, !!user),
    staleTime: 60_000,
  });
}

/**
 * staking 写动作(Transfer / Stake / Unstake)后的「写后回读」入口:失效全部用户态概览。
 * query key 是本 context 的实现细节,壳只说「刷 staking 概览」(形制同 vaults `useRefreshVaultReads`)。
 *
 * `["staking","validators"]` **刻意不失效**:官方 `refresh()` 同样只失效用户态口,全网 Total Staked
 * 与验证人表 Stake 列跟着 60s staleTime 走(ADR-0107 D3 逐条镜像)。
 */
export function useRefreshStakingOverview(): () => Promise<void> {
  const queryClient = useQueryClient();
  // 返回稳定引用：调用方（如弹窗 mount 时的 useEffect）需要把它放进依赖数组而不触发无限重跑。
  return useCallback(
    () => queryClient.invalidateQueries({ queryKey: [...STAKING_OVERVIEW_QUERY_KEY] }),
    [queryClient],
  );
}
