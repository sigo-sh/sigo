import { useQueries } from "@tanstack/react-query";

import type { OutcomeBrowseMarket } from "../../domain/entities/OutcomeQuestion";
import { useOutcomeRuntime } from "../providers/outcomeRuntimeSlot";

const EMPTY: ReadonlyArray<OutcomeBrowseMarket> = [];

/**
 * 已结算（已从 `outcomeMeta` 下架）outcome 的市场回查：账户历史里的 fill / 历史单仍带着这些 outcome 的
 * `#` coin，在架 universe 查不到。已结算是不可变事实，按 outcomeId 分 key、`staleTime: Infinity`；
 * 调用方只传 universe 里**查不到**的 id。回查失败 / 未知 id 时该 id 不出现在 `markets` 里（不抛、不占位），
 * 由消费方决定怎么退化。
 */
export function useSettledOutcomeMarkets(outcomeIds: ReadonlyArray<number>): {
  readonly markets: ReadonlyArray<OutcomeBrowseMarket>;
  readonly isLoading: boolean;
} {
  const runtime = useOutcomeRuntime();
  /* eslint-disable @tanstack/query/exhaustive-deps -- runtime 与网络同寿（ADR-0019），repository 实例由 network 唯一决定，不进 key（ADR-0169） */
  return useQueries({
    queries: outcomeIds.map((outcomeId) => ({
      queryKey: ["outcome", "settled", runtime.network, outcomeId],
      queryFn: () => runtime.info.getSettledOutcomeMarkets(outcomeId),
      staleTime: Infinity,
    })),
    combine: (results) => ({
      markets: results.flatMap((result) => result.data ?? EMPTY),
      isLoading: results.some((result) => result.isLoading),
    }),
  });
  /* eslint-enable @tanstack/query/exhaustive-deps -- 见上 */
}
