import { useQuery } from "@tanstack/react-query";

import { demandQueryGates, type Address, type MarketDataDemand } from "@sigla/shared-kernel";

import { useLendingRepository } from "./lendingRuntimeSlot";

/**
 * 读新鲜度：`cached` 走 staleTime 缓存；`onView` = 视图挂载与窗口聚焦时总回读
 * （Earn 页口径，同官方 `staleTime: 0`），写后回读另由 mutation 负责。
 */
export type LendingReadFreshness = "cached" | "onView";

function freshnessOptions(freshness: LendingReadFreshness) {
  return freshness === "onView"
    ? ({ refetchOnMount: "always", refetchOnWindowFocus: "always" } as const)
    : {};
}

export function useLendingReserves(freshness: LendingReadFreshness = "cached") {
  const repository = useLendingRepository();
  return useQuery({
    queryKey: ["lending", "reserves", repository],
    queryFn: () => repository.getReserves(),
    staleTime: 60_000,
    ...freshnessOptions(freshness),
  });
}

export function useLendingAccountState(
  address: Address | undefined,
  freshness: LendingReadFreshness = "cached",
) {
  const repository = useLendingRepository();
  return useQuery({
    queryKey: ["lending", "account", repository, address],
    queryFn: () => repository.getAccountState(address!),
    enabled: address !== undefined,
    staleTime: 30_000,
    ...freshnessOptions(freshness),
  });
}

/**
 * Earn Interest 读模型（全量历史，新→旧）。Earn 页 Interest tab 与 Portfolio Interest 视图共用同一缓存。
 * 官方走 WS，SDK 0.33.1 无此订阅；数据按小时产生，REST 60s 轮询等价（ADR-0165）。
 */
export function useEarnInterest(address: Address | undefined, demand: MarketDataDemand) {
  const repository = useLendingRepository();
  return useQuery({
    queryKey: ["lending", "interest", repository, address],
    queryFn: () => repository.getInterestHistory(address!),
    ...demandQueryGates(demand, address !== undefined),
    refetchInterval: 60_000,
  });
}
