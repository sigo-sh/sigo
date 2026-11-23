import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { demandQueryGates, type MarketDataDemand } from "@sigla/shared-kernel";

import { loadValidators } from "../../application/stakingReadProjection";
import type { Validator } from "../../domain/Staking";
import { useStakingRuntime } from "../providers/stakingRuntimeSlot";

/** 公共 validator 列表(validatorSummaries 投影)。无 address 依赖,登出可用。 */
export function useValidators(demand: MarketDataDemand): UseQueryResult<Validator[], Error> {
  const runtime = useStakingRuntime();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与 Provider 同寿；公共列表没有 adapter 身份维度
  return useQuery<Validator[]>({
    queryKey: ["staking", "validators"],
    queryFn: () => loadValidators(runtime.info),
    ...demandQueryGates(demand, true),
    staleTime: 60_000,
  });
}
