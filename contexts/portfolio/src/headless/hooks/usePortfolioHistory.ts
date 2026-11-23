import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import type { Address } from "@sigla/shared-kernel";

import type { PortfolioHistorySnapshot } from "../../domain/PortfolioHistory";
import { usePortfolioRuntime } from "../providers/portfolioRuntimeSlot";

export function usePortfolioHistory(
  user: Address | undefined,
): UseQueryResult<ReadonlyArray<PortfolioHistorySnapshot>, Error> {
  const runtime = usePortfolioRuntime();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与 Provider 同寿；user 才是查询身份
  return useQuery<ReadonlyArray<PortfolioHistorySnapshot>>({
    queryKey: ["portfolio", "history", user],
    queryFn: () => {
      if (!user) throw new Error("usePortfolioHistory: no user");
      return runtime.info.getPortfolioHistory(user);
    },
    enabled: user !== undefined,
    staleTime: 60_000,
  });
}
