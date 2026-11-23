/**
 * RuntimeChaseBboSource — 把 perps runtime 的**独立 BBO feed** 接成 `ChaseBboSource`。
 *
 * Chase 的展示价（`Current chase price`）与运行中会话的每次重定价必须同源，且都只能读
 * HL 原生 `bbo` channel：可分组的 `l2Book` 帧不回显 `nSigFigs`，从它推 BBO 会把分组桶宽
 * 当成真实最优买卖价（SIGLA-378）。
 */
import type { CoinFeed } from "@sigla/shared-kernel";
import type { ChaseBboSource } from "@sigla/trading-kernel";

import { projectPerpsBbo } from "../../domain/entities/OrderBookProjection";
import type { PerpMarket } from "../../domain/entities/PerpMarket";
import type { BboState } from "../../infrastructure/realtime/marketDataFeeds";

export class RuntimeChaseBboSource implements ChaseBboSource<PerpMarket> {
  private readonly feed: CoinFeed<BboState>;

  constructor(feed: CoinFeed<BboState>) {
    this.feed = feed;
  }

  read(market: PerpMarket) {
    const coin = market.coin;
    const snapshot = this.feed.receivedFor(coin).getState().snapshot;
    if (!snapshot) return undefined;
    const bbo = projectPerpsBbo(
      snapshot.bid === null ? [] : [snapshot.bid],
      snapshot.ask === null ? [] : [snapshot.ask],
    );
    if (bbo.bid === undefined || bbo.ask === undefined) return undefined;
    return { bid: bbo.bid, ask: bbo.ask };
  }

  retain(market: PerpMarket): () => void {
    return this.feed.retain(market.coin, { display: false });
  }
}
