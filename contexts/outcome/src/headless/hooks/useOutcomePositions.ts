import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

import {
  filterOutcomePositions,
  projectOutcomePositions,
  resolveOutcomePositionMarketFilter,
  type OutcomePosition,
  type OutcomePositionFilters,
} from "../../application/account/projectOutcomePositions";
import {
  summarizeOutcomePositions,
  type OutcomePositionsSummary,
} from "../../application/account/summarizeOutcomePositions";
import { useOutcomeBalances } from "./useOutcomeBalances";
import { useOutcomeUniverse } from "./useOutcomeUniverse";

/**
 * 持仓读模型：全部已识别持仓 + 按 `filters` 筛好的可见行（Market 过滤值先做「无活跃语境自愈」，
 * tab 计数与表格渲染共用同一份）+ 合计摘要。不传 `filters` → 可见行 = 全部。
 */
export function useOutcomePositions(
  address: Address | undefined,
  demand: MarketDataDemand,
  filters?: OutcomePositionFilters,
): {
  readonly positions: ReadonlyArray<OutcomePosition>;
  readonly visiblePositions: ReadonlyArray<OutcomePosition>;
  readonly summary: OutcomePositionsSummary;
  readonly isLoading: boolean;
  readonly isError: boolean;
} {
  const balances = useOutcomeBalances(address, demand);
  const universe = useOutcomeUniverse(demand);
  // standalone 与 question 都要投影（SIGLA-1448）——持仓侧不按浏览 kind 过滤。
  const positions = projectOutcomePositions(balances.balances, universe.markets);
  return {
    positions,
    visiblePositions:
      filters === undefined
        ? positions
        : filterOutcomePositions(positions, {
            ...filters,
            market: resolveOutcomePositionMarketFilter(filters.market, filters.activeMarketKey),
          }),
    summary: summarizeOutcomePositions(positions),
    // 估值吃 mark（实时市场数据）：live 未到时 `markPrice` / `positionValue` / `pnl` 为 null，仍是加载态。
    isLoading: balances.isLoading || universe.isLoading || universe.isMarketDataLoading,
    isError: balances.isError || universe.isError,
  };
}
