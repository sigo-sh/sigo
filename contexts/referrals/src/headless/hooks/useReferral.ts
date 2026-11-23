import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { demandQueryGates, type Address, type MarketDataDemand } from "@sigla/shared-kernel";

import { loadReferralOverview } from "../../application/referralReadProjection";
import type { ReferralOverview } from "../../domain/Referral";
import { useReferralRuntime } from "../providers/referralRuntimeSlot";

/** 用户态 referral 查询的 query key 前缀；写路径（SIGLA-1388）落地后按此失效。 */
const REFERRAL_OVERVIEW_QUERY_KEY = ["referral", "overview"] as const;

/**
 * 用户推荐返佣概览。登出不 enable。
 *
 * `staleTime: 0`：写路径（Enter/Create Code、Claim Rewards）落地后要立刻看到新数值，
 * 同 staking `useStakingOverview` 口径。
 */
export function useReferral(
  user: Address | undefined,
  demand: MarketDataDemand,
): UseQueryResult<ReferralOverview, Error> {
  const runtime = useReferralRuntime();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与 Provider 同寿；user 才是查询身份
  return useQuery<ReferralOverview>({
    queryKey: [...REFERRAL_OVERVIEW_QUERY_KEY, user],
    queryFn: () => loadReferralOverview(runtime.info, user as Address),
    ...demandQueryGates(demand, !!user),
    staleTime: 0,
  });
}

/** referral 写动作（SIGLA-1388）落地后的「写后回读」入口：失效用户态概览。 */
export function useRefreshReferral(): () => Promise<void> {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: [...REFERRAL_OVERVIEW_QUERY_KEY] });
}
