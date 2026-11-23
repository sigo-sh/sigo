import { useEffect, useMemo } from "react";

import type { HlOrderBookState, MarketDataDemand } from "@sigla/shared-kernel";

import { readSpotOrderBookDisplay } from "../../../application/market-data/spotOrderBookDisplay";
import type { SpotMarket } from "../../../domain/entities/SpotMarket";
import type { SpotL2BookSnapshot } from "../../../infrastructure/spotChannels";
import { useSpotRuntime } from "../../providers/spotRuntimeSlot";
import { useDisplaySelection } from "./useDisplaySelection";

/** 完整 SpotMarket 进入、snapshot + grouping 同一状态面出去的 Published Interface。 */
export function useSpotOrderBook(
  market: SpotMarket | undefined,
  demand: MarketDataDemand,
): HlOrderBookState<SpotL2BookSnapshot> {
  return useSpotOrderBookSelection(market, (state) => state, demand);
}

export function useSpotOrderBookSelection<T>(
  market: SpotMarket | undefined,
  selector: (state: HlOrderBookState<SpotL2BookSnapshot>) => T,
  demand: MarketDataDemand,
): T {
  const registry = useSpotRuntime().orderBooks;
  const book = registry.forMarket(market);
  const source = useMemo(
    () => ({
      getSnapshot: () => readSpotOrderBookDisplay(book),
      subscribe: (listener: () => void) => book.subscribe(listener),
    }),
    [book],
  );
  // 数据需求单独持有：被 sheet 盖住只停发布，订阅照旧——撤订阅换来的只是一轮 unsub/resub。
  const { display, data } = demand;
  useEffect(
    () => (market === undefined || !data ? undefined : registry.retain(market)),
    [market, registry, data],
  );
  return useDisplaySelection(source, selector, display);
}
