import { useEffect, useState } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";

import type { CoinFeed, Unsubscribe } from "@sigla/shared-kernel";

import { projectPerpsBbo, type PerpsBbo } from "../../../domain/entities/OrderBookProjection";
import type { BboState } from "../../../infrastructure/realtime/marketDataFeeds";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";

export type PerpsBboByCoin = Readonly<Record<string, PerpsBbo>>;

const EMPTY_BBO: PerpsBbo = { bid: undefined, ask: undefined };

class PerpsBboProjection {
  readonly store = createStore<PerpsBboByCoin>(() => ({}));

  private readonly feed: CoinFeed<BboState>;
  private readonly subscriptions = new Map<string, Unsubscribe>();
  private coins: ReadonlySet<string> = new Set();

  constructor(feed: CoinFeed<BboState>) {
    this.feed = feed;
  }

  setCoins(coins: ReadonlyArray<string>): void {
    const nextCoins = new Set(coins);
    this.coins = nextCoins;
    for (const [coin, unsubscribe] of this.subscriptions) {
      if (nextCoins.has(coin)) continue;
      unsubscribe();
      this.subscriptions.delete(coin);
    }
    for (const coin of nextCoins) {
      if (this.subscriptions.has(coin)) continue;
      const coinStore = this.feed.storeFor(coin);
      const unsubscribeStore = coinStore.subscribe(() => this.publish());
      const releaseFeed = this.feed.retain(coin);
      this.subscriptions.set(coin, () => {
        unsubscribeStore();
        releaseFeed();
      });
    }
    this.publish();
  }

  destroy(): void {
    for (const unsubscribe of this.subscriptions.values()) unsubscribe();
    this.subscriptions.clear();
  }

  private publish(): void {
    const projection: Record<string, PerpsBbo> = {};
    for (const coin of this.coins) {
      const snapshot = this.feed.storeFor(coin).getState().snapshot;
      projection[coin] = snapshot
        ? projectPerpsBbo(
            snapshot.bid === null ? [] : [snapshot.bid],
            snapshot.ask === null ? [] : [snapshot.ask],
          )
        : EMPTY_BBO;
    }
    this.store.setState(projection, true);
  }
}

/**
 * 多 coin top-of-book 投影；只提供 Chase 等进程需要的最优买卖价。
 * 完整盘口档位继续使用 `useOrderBook`，本 hook 不替代它。
 */
export function usePerpsBbo(coins: ReadonlyArray<string>): PerpsBboByCoin {
  const feed = usePerpsRuntime().bbo;
  const [projection] = useState(() => new PerpsBboProjection(feed));
  const coinKey = [...new Set(coins)].join("\0");

  useEffect(
    () => projection.setCoins(coinKey === "" ? [] : coinKey.split("\0")),
    [coinKey, projection],
  );
  useEffect(() => () => projection.destroy(), [projection]);

  return useStore(projection.store);
}
