import { useEffect } from "react";
import { createStore } from "zustand/vanilla";

import type { MarketDataDemand } from "@sigla/shared-kernel";

import type { L2BookSnapshot } from "../../infrastructure/outcomeChannels";
import { useOutcomeRuntime } from "../providers/outcomeRuntimeSlot";
import { useDisplayStore } from "./useDisplaySelection";

const empty = createStore<{ readonly snapshot: L2BookSnapshot | undefined }>(() => ({
  snapshot: undefined,
}));

/** 未分组 Yes 簿独立订阅，与可视 grouping 切换解耦；订阅 / 发布需求语义同 `useOutcomeOrderBook`。 */
export function useOutcomeRawOrderBook(
  coin: string | undefined,
  { display, data }: MarketDataDemand,
): L2BookSnapshot | undefined {
  const feed = useOutcomeRuntime().rawBooks;
  useEffect(
    () => (coin === undefined || !data ? undefined : feed.retain(coin)),
    [coin, data, feed],
  );
  return useDisplayStore(
    coin === undefined ? empty : feed.storeFor(coin),
    (state) => state.snapshot,
    display,
  );
}
