import { defineCoinFeed, type FreshnessSource, type Unsubscribe } from "@sigla/shared-kernel";

import { OutcomeTicker, type OutcomeAssetCtx } from "../domain/entities/OutcomeTicker";

export interface OutcomeAssetCtxState {
  readonly ticker: OutcomeTicker | undefined;
}

/** 实体只在新快照写边界归一化，received/display 生命周期由 CoinFeed 管理。 */
export function createOutcomeAssetCtxFeed(
  subscribe: (coin: string, push: (ctx: OutcomeAssetCtx) => void) => Unsubscribe,
  freshness?: (coin: string) => FreshnessSource,
) {
  return defineCoinFeed<OutcomeAssetCtx, OutcomeAssetCtxState>({
    mode: "latest",
    initial: () => ({ ticker: undefined }),
    subscribe,
    freshness,
    reduce: (ctx) => ({ ticker: new OutcomeTicker(ctx) }),
  });
}
