import { useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from "react";

import {
  createDisplaySubscription,
  type HlOrderBookState,
  type MarketDataDemand,
} from "@sigla/shared-kernel";

import type { OutcomeMarket } from "../../domain/entities/OutcomeMarket";
import type { L2BookSnapshot } from "../../infrastructure/outcomeChannels";
import { useOutcomeRuntime } from "../providers/outcomeRuntimeSlot";

/**
 * 完整 OutcomeMarket 进入、Yes snapshot + 专用 grouping 同一状态面出去。
 * 订阅只跟 `demand.data` 走；`demand.display` 为假（被遮挡）只停发布，已收到的快照原样保留（ADR-0130）。
 */
export function useOutcomeOrderBook(
  market: OutcomeMarket | undefined,
  { display, data }: MarketDataDemand,
): HlOrderBookState<L2BookSnapshot> {
  const registry = useOutcomeRuntime().orderBooks;
  const book = registry.forMarket(market);

  useEffect(
    () => (market === undefined || !data ? undefined : registry.retain(market)),
    [market, data, registry],
  );

  // 外部订阅对象需要稳定身份，Compiler 不能代管 useSyncExternalStore 的协议生命周期。
  const selection = useMemo(
    () =>
      createDisplaySubscription({
        getSnapshot: () => book.getState(),
        subscribe: (listener) => book.subscribe(listener),
      }),
    [book],
  );
  useLayoutEffect(() => selection.setActive(display), [display, selection]);
  return useSyncExternalStore(selection.subscribe, selection.getSnapshot, selection.getSnapshot);
}
