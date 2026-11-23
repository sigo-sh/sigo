import { useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from "react";

import { createDisplaySubscription, type MarketDataDemand } from "@sigla/shared-kernel";

import { outcomeHeaderOpenInterest } from "../../domain/calculators/outcomeHeaderStats";
import { useOutcomeRuntime } from "../providers/outcomeRuntimeSlot";

function useOutcomeTicker(coin: string | undefined, { data, display }: MarketDataDemand) {
  const feed = useOutcomeRuntime().assetCtx;
  // 遮挡只撤展示需求；保留数据持有，避免 sole consumer 退订再重订。
  useEffect(
    () => (coin && data ? feed.retain(coin, { display: false }) : undefined),
    [coin, data, feed],
  );
  useEffect(
    () => (coin && data && display ? feed.retain(coin) : undefined),
    [coin, data, display, feed],
  );
  const store = feed.storeFor(coin ?? "");
  // 外部订阅对象需要稳定身份，Compiler 不能代管 useSyncExternalStore 的协议生命周期。
  const selection = useMemo(
    () =>
      createDisplaySubscription({
        getSnapshot: () => store.getState(),
        subscribe: (listener) => store.subscribe(listener),
      }),
    [store],
  );
  useLayoutEffect(() => selection.setActive(display), [display, selection]);
  const read = () => selection.getSnapshot().ticker;
  return useSyncExternalStore(selection.subscribe, read, read);
}

/** 当前 URL 侧行情与对侧 OI；两侧都从本次订阅收到的可信快照取值。 */
export function useOutcomeHeaderStats(
  coin: string | undefined,
  oppositeCoin: string | undefined,
  demand: MarketDataDemand,
) {
  const ticker = useOutcomeTicker(coin, demand);
  const opposite = useOutcomeTicker(oppositeCoin, demand);
  return { ticker, openInterest: outcomeHeaderOpenInterest(ticker, opposite) };
}
