/**
 * outcomeCtxsFeed — outcome 浏览 universe 的全市场实时 ctx（`spotAssetCtxs` WS，SIGLA-1360）。
 *
 * 取代 REST `spotMetaAndAssetCtxs` 的 30s 轮询：~15s 一帧（SIGLA-699 spike），按 outcome coin
 * 建 map，供 `useOutcomeUniverse` 叠加概率 / 24h 量 / OI 输入。`resetOnRelease: false`（保留
 * 最后一帧）同 `contexts/spot` 的 `createSpotCtxsFeed`——擦空的代价是回屏瞬间整张卡片表退回
 * 骨架，比残留最多 15s 前的价更重。
 *
 * `initial` 用 `ctxs: undefined` 区分「本次订阅还没收到过帧」与「收到过但为空」，供 hook 判
 * `isMarketDataReady`（同 React Query `data !== undefined` 的语义）。
 */
import { SnapshotFeed, type FreshnessSource, type Unsubscribe } from "@sigla/shared-kernel";

import type { OutcomeCtxFrameEntry } from "./outcomeChannels";
import type { OutcomeAssetCtxDto } from "./outcomeUniverseDto";

export interface OutcomeCtxsState {
  readonly ctxs: ReadonlyMap<string, OutcomeAssetCtxDto> | undefined;
}

export type SubscribeOutcomeCtxs = (
  cb: (entries: ReadonlyArray<OutcomeCtxFrameEntry>) => void,
) => Unsubscribe;

export type OutcomeCtxsFeed = SnapshotFeed<ReadonlyArray<OutcomeCtxFrameEntry>, OutcomeCtxsState>;

export function createOutcomeCtxsFeed(
  subscribe: SubscribeOutcomeCtxs,
  freshness?: FreshnessSource,
): OutcomeCtxsFeed {
  return new SnapshotFeed<ReadonlyArray<OutcomeCtxFrameEntry>, OutcomeCtxsState>({
    initial: () => ({ ctxs: undefined }),
    resetOnRelease: false,
    subscribe,
    freshness,
    reduce: (entries) => ({
      ctxs: new Map(
        entries.map((ctx) => [
          ctx.coin,
          {
            coin: ctx.coin,
            dayNtlVlm: ctx.dayNtlVlm,
            circulatingSupply: ctx.circulatingSupply,
            markPx: ctx.markPx,
          },
        ]),
      ),
    }),
  });
}
