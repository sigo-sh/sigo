import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { demandQueryGates, type Address, type MarketDataDemand } from "@sigla/shared-kernel";

import type { EarnAction } from "../domain/EarnAction";
import { useEarnActionLedger } from "./lendingRuntimeSlot";

/**
 * Earn Action 读模型（新→旧）：REST 全量作首屏，账本 WS 增量并入同一缓存，写操作后新行无需刷新即出现。
 * WS 首帧快照与 REST 重叠，按 `EarnAction.id` 去重合并（账本只增不改）。
 */
export function useEarnActions(address: Address | undefined, demand: MarketDataDemand) {
  const ledger = useEarnActionLedger();
  const queryClient = useQueryClient();
  const queryKey = ["lending", "earnActions", ledger, address] as const;
  const query = useQuery({
    queryKey,
    queryFn: async () => sortNewestFirst(await ledger.read(address!)),
    ...demandQueryGates(demand, address !== undefined),
    refetchInterval: false,
  });
  // 失焦即退订（ADR-0130）：WS 与 REST 是同一份账本的两条腿，闸同落。
  const wantsData = demand.data;
  useEffect(() => {
    if (address === undefined || !wantsData) return;
    return ledger.subscribe(address, (incoming) => {
      queryClient.setQueryData<ReadonlyArray<EarnAction>>(
        ["lending", "earnActions", ledger, address],
        // REST 首屏未到时不写缓存：否则快照子集会冒充全量、并阻止首屏读取。
        (current) => (current === undefined ? current : mergeEarnActions(current, incoming)),
      );
    });
  }, [address, ledger, queryClient, wantsData]);
  return query;
}

function sortNewestFirst(actions: ReadonlyArray<EarnAction>): ReadonlyArray<EarnAction> {
  return [...actions].sort((a, b) => b.time - a.time);
}

export function mergeEarnActions(
  current: ReadonlyArray<EarnAction>,
  incoming: ReadonlyArray<EarnAction>,
): ReadonlyArray<EarnAction> {
  const known = new Set(current.map((action) => action.id));
  const fresh = incoming.filter((action) => !known.has(action.id));
  return fresh.length === 0 ? current : sortNewestFirst([...current, ...fresh]);
}
