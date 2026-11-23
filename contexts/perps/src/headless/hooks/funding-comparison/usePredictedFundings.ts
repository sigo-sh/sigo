/**
 * usePredictedFundings —— predictedFundings 一次性快照（Funding Comparison 页专用，SIGLA-1368）。
 * 页面加载拉一次，不轮询、不设 `refetchInterval`（官方页面同此行为）。
 */
import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import type { PredictedFundingsDto } from "../../../infrastructure/catalog/predictedFundingsDto";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";

export function usePredictedFundings(): UseQueryResult<PredictedFundingsDto> {
  const { info, network } = usePerpsRuntime();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与网络同寿（ADR-0019），repository 实例由 network 唯一决定，不进 key（ADR-0169）
  return useQuery({
    queryKey: ["perps", "predictedFundings", network],
    queryFn: () => info.getPredictedFundingsDto(),
  });
}
