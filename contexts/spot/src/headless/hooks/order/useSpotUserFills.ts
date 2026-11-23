import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { demandQueryGates, type Address, type MarketDataDemand } from "@sigla/shared-kernel";

import type { SpotFill } from "../../../domain/entities/SpotFill";
import { useSpotRuntime } from "../../providers/spotRuntimeSlot";

export function useSpotUserFills(
  address: Address | undefined,
  demand: MarketDataDemand,
  aggregateByTime = false,
): {
  readonly data: ReadonlyArray<SpotFill>;
  readonly isLoading: boolean;
  /** 已有成功快照（REST 返回或 WS 首帧写入缓存）；零行与「还没到」靠它区分（SIGLA-519 口径）。 */
  readonly hasSnapshot: boolean;
  readonly isError: boolean;
  readonly refetch: () => Promise<unknown>;
} {
  const runtime = useSpotRuntime();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["spot", "user-fills", address, runtime.info, aggregateByTime],
    // 非聚合态 REST 只做历史打底：WS 快照只带最近 N 笔（depth 未文档化，testnet 实测 30 笔），
    // 历史成交（如 K 线 B/S 标记要的数周前成交）只能靠 REST 拿；与先到的 WS 帧并集合并，谁先到都不丢。
    queryFn: async ({ client, queryKey }) => {
      const fills = await runtime.info.getUserFills(address!, aggregateByTime);
      if (aggregateByTime) return fills;
      return mergeSpotFills(client.getQueryData<ReadonlyArray<SpotFill>>(queryKey) ?? [], fills);
    },
    ...demandQueryGates(demand, address !== undefined),
    refetchInterval: false,
  });
  // 失焦即退订（ADR-0130）：这条 WS 与上面那条 query 是同一份成交的两条腿，闸要同时落。
  const wantsData = demand.data;
  useEffect(() => {
    if (!address || aggregateByTime || !wantsData) return;
    return runtime.sub.subscribeAccountUserFills(address, (incoming) => {
      queryClient.setQueryData<ReadonlyArray<SpotFill>>(
        ["spot", "user-fills", address, runtime.info, aggregateByTime],
        (current) => mergeSpotFills(current ?? [], incoming),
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

/**
 * 成交是不可变 append-only 账本：WS 快照也走并集合并、不整体替换——快照只带最近 N 笔，
 * 替换会把 REST 打底的历史截掉（同 perps `mergeFundings` 口径）。
 */
function mergeSpotFills(
  previous: ReadonlyArray<SpotFill>,
  incoming: ReadonlyArray<SpotFill>,
): ReadonlyArray<SpotFill> {
  const byIdentity = new Map(
    previous.map((fill) => [`${fill.timestamp}:${fill.coin}:${fill.tid}`, fill]),
  );
  for (const fill of incoming) byIdentity.set(`${fill.timestamp}:${fill.coin}:${fill.tid}`, fill);
  return [...byIdentity.values()]
    .sort((left, right) => right.timestamp - left.timestamp)
    .slice(0, 2_000);
}
