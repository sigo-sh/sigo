// Explore › Earn 的表格读模型装配（SIGLA-1048 从 EarnTab 抽出）——Earn 子 tab 与写动作 sheet 共用一份：
// sheet 归 Earn 子 tab 持有（ADR-0233），候选项（MAX / 可选 token）必须随权威读回实时重算，不能吃打开那一刻的快照。
// 两处同参调用，React Query 按 queryKey 去重，不多发请求、不多开订阅。借贷投影 / 候选 / 汇总全在
// `@sigla/lending` 的 `useEarnTablesModel`（与 web Lend tab 同一读模型）；本壳只组合 Spot 的两份读态。
import { useEarnTablesModel } from "@sigla/lending";
import type { Address, MarketDataDemand } from "@sigla/shared-kernel";
import { useSpotBalanceList, useSpotMarkets } from "@sigla/spot";

export function useEarnTables(address: Address | undefined, demand: MarketDataDemand) {
  const spot = useSpotMarkets(demand);
  const spotBalances = useSpotBalanceList(address, demand);
  // Earn 是借贷权威视图：reserves / 账户状态挂载与回前台总回读（同 web `onView`；写后回读由 mutation 负责）；
  // 网络级借款闸（ADR-0165 §5）由读模型取自注入的 platform runtime。
  const model = useEarnTablesModel({
    address,
    demand,
    tokens: { data: spot.tokens, isLoading: spot.isLoading, isError: spot.isError },
    spotBalances: {
      data: spotBalances.balances,
      isLoading: spotBalances.isLoading,
      isError: spotBalances.isError,
    },
  });
  return { ...model, spot };
}
