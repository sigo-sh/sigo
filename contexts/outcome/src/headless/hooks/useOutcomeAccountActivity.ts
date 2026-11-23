import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { demandQueryGates, type Address, type MarketDataDemand } from "@sigla/shared-kernel";

import type { OutcomeFill } from "../../domain/entities/OutcomeFill";
import type { OutcomeHistoricalOrder } from "../../domain/entities/OutcomeHistoricalOrder";
import { OutcomeOpenOrder } from "../../domain/entities/OutcomeOpenOrder";
import { useOutcomeRuntime } from "../providers/outcomeRuntimeSlot";

export function useOutcomeOpenOrders(
  address: Address | undefined,
  demand: MarketDataDemand,
): {
  readonly data: ReadonlyArray<OutcomeOpenOrder>;
  readonly isLoading: boolean;
} {
  const runtime = useOutcomeRuntime();
  const queryClient = useQueryClient();
  const query = useQuery<ReadonlyArray<OutcomeOpenOrder>>({
    queryKey: ["outcome", "open-orders", address, runtime.account],
    notifyOnChangeProps: demand.display ? undefined : [],
    queryFn: () => runtime.account.getOpenOrders(address!),
    enabled: false,
  });
  // `enabled:false` 的纯 WS 槽：数据轴只管订阅在不在（ADR-0130 决策 2）。
  const wantsData = demand.data;
  useEffect(() => {
    if (!address || !wantsData) return;
    return runtime.sub.subscribeOpenOrders(address, (data) => {
      queryClient.setQueryData(
        ["outcome", "open-orders", address, runtime.account],
        data.map(
          (order) =>
            new OutcomeOpenOrder({
              oid: order.oid,
              coin: order.coin,
              side: order.side,
              limitPrice: order.limitPx,
              size: order.sz,
              originalSize: order.origSz,
              timestamp: order.timestamp,
              orderType: order.orderType,
            }),
        ),
      );
    });
  }, [address, queryClient, runtime, wantsData]);
  return {
    data: query.data ?? [],
    isLoading: address !== undefined && query.data === undefined,
  };
}

export function useOutcomeOrderHistory(address: Address | undefined): {
  readonly data: ReadonlyArray<OutcomeHistoricalOrder>;
  readonly isLoading: boolean;
  /** 已有成功快照；零行与「还没到 / 失败兜了空数组」靠它区分（SIGLA-519 口径）。 */
  readonly hasSnapshot: boolean;
  readonly isError: boolean;
  readonly refetch: () => Promise<unknown>;
} {
  const runtime = useOutcomeRuntime();
  const query = useQuery({
    queryKey: ["outcome", "order-history", address, runtime.account],
    queryFn: ({ signal }) => runtime.account.getHistoricalOrders(address!, signal),
    enabled: address !== undefined,
    refetchInterval: false,
  });
  return {
    data: query.data ?? [],
    isLoading: query.isLoading,
    hasSnapshot: query.data !== undefined,
    isError: query.isError,
    refetch: () => query.refetch(),
  };
}

export function useOutcomeUserFills(
  address: Address | undefined,
  demand: MarketDataDemand,
  aggregateByTime = false,
): {
  readonly data: ReadonlyArray<OutcomeFill>;
  readonly isLoading: boolean;
  /** 已有成功快照（REST 返回或 WS 首帧写入缓存）；零行与「还没到」靠它区分（SIGLA-519 口径）。 */
  readonly hasSnapshot: boolean;
  readonly isError: boolean;
  readonly refetch: () => Promise<unknown>;
} {
  const runtime = useOutcomeRuntime();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["outcome", "user-fills", address, runtime.account, aggregateByTime],
    queryFn: () => runtime.account.getUserFills(address!, aggregateByTime),
    ...demandQueryGates(demand, address !== undefined && aggregateByTime),
    refetchInterval: false,
  });
  // 失焦即退订（ADR-0130）：WS 与 query 是同一份成交的两条腿，闸同时落。
  const wantsData = demand.data;
  useEffect(() => {
    if (!address || aggregateByTime || !wantsData) return;
    return runtime.sub.subscribeUserFills(address, (incoming, isSnapshot) => {
      queryClient.setQueryData<ReadonlyArray<OutcomeFill>>(
        ["outcome", "user-fills", address, runtime.account, aggregateByTime],
        (current) => mergeOutcomeFills(current ?? [], incoming, isSnapshot),
      );
    });
  }, [address, aggregateByTime, queryClient, runtime, wantsData]);
  return {
    data: query.data ?? [],
    isLoading: aggregateByTime
      ? query.isLoading
      : address !== undefined && query.data === undefined,
    hasSnapshot: query.data !== undefined,
    isError: query.isError,
    refetch: () => query.refetch(),
  };
}

function mergeOutcomeFills(
  previous: ReadonlyArray<OutcomeFill>,
  incoming: ReadonlyArray<OutcomeFill>,
  isSnapshot: boolean,
): ReadonlyArray<OutcomeFill> {
  if (isSnapshot) return incoming;
  const byIdentity = new Map(
    previous.map((fill) => [`${fill.timestamp}:${fill.coin}:${fill.tid}`, fill]),
  );
  for (const fill of incoming) byIdentity.set(`${fill.timestamp}:${fill.coin}:${fill.tid}`, fill);
  return [...byIdentity.values()]
    .sort((left, right) => right.timestamp - left.timestamp)
    .slice(0, 2_000);
}
