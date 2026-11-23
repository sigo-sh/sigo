import { useEffect } from "react";

import type { HlOrderBookState, MarketDataDemand } from "@sigla/shared-kernel";

import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { L2BookSnapshot } from "../../../infrastructure/realtime/perpsChannels";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { useDisplayStore } from "./useDisplaySelection";

/** 完整 PerpMarket 进入、snapshot + grouping 同一状态面出去的 Published Interface。 */
export function usePerpsOrderBook(
  market: PerpMarket | undefined,
  demand: MarketDataDemand,
): HlOrderBookState<L2BookSnapshot> {
  return usePerpsOrderBookSelection(market, (state) => state, demand);
}

export function usePerpsOrderBookSelection<T>(
  market: PerpMarket | undefined,
  selector: (state: HlOrderBookState<L2BookSnapshot>) => T,
  demand: MarketDataDemand,
): T {
  const registry = usePerpsRuntime().orderBooks;
  const book = registry.forMarket(market);
  // 数据需求单独持有：被 sheet 盖住只停发布，订阅照旧——撤订阅换来的只是一轮 unsub/resub。
  const { display, data } = demand;
  useEffect(
    () => (market === undefined || !data ? undefined : registry.retain(market)),
    [market, registry, data],
  );
  return useDisplayStore(book, selector, display);
}
