/**
 * OutcomeSubscriptionRepository — Outcome context 的 WS 读 ACL。
 *
 * channel 的 key/open/decode 声明在 `outcomeChannels.ts`（纯 spec，decode 可单测）；本 repo 只做
 * 「spec + args → 公开 cb」分派，`bindChannels` 收编 transport.shared + 过滤仪式。
 */
import type { SubscriptionClient } from "@nktkas/hyperliquid";

import {
  bindChannels,
  type Address,
  type ChannelSubscribe,
  type FreshnessSource,
  type HyperliquidTransport,
  type Unsubscribe,
} from "@sigla/shared-kernel";

import type { OutcomeBalanceFields } from "../domain/entities/OutcomeBalance";
import type { OutcomeFill } from "../domain/entities/OutcomeFill";
import type { OutcomeAssetCtx } from "../domain/entities/OutcomeTicker";
import {
  allMidsChannel,
  l2BookChannel,
  openOrdersChannel,
  outcomeAssetCtxChannel,
  outcomeCtxsChannel,
  spotStateChannel,
  tradesChannel,
  userFillsChannel,
  type L2BookSnapshot,
  type OutcomeCtxFrameEntry,
  type OutcomeOpenOrder,
  type OutcomeTrade,
} from "./outcomeChannels";

// 解码产物类型对外仍从本 repo 出口（消费方 import 不变）。
export type { L2BookSnapshot, OutcomeOpenOrder, OutcomeTrade } from "./outcomeChannels";

export class OutcomeSubscriptionRepository {
  private readonly transport: HyperliquidTransport;
  private readonly channel: ChannelSubscribe;

  constructor(transport: HyperliquidTransport, client: SubscriptionClient) {
    this.transport = transport;
    this.channel = bindChannels(transport, client);
  }

  // —— 行情 channel 的新鲜度（ADR-0324）：transport 对订阅 key 的判定，与 perps / spot 同 key 同一真相 ——

  /** `l2Book`：事件 channel，只看连接态与失效（盘口超时判据归 `HlOrderBook`）。 */
  l2BookFreshness(coin: string): FreshnessSource {
    return this.transport.freshnessOf(l2BookChannel.key(coin));
  }

  /** `activeAssetCtx`：~1s 周期，按 2s 登记。 */
  assetCtxFreshness(coin: string): FreshnessSource {
    return this.transport.freshnessOf(outcomeAssetCtxChannel.key(coin));
  }

  /** `allMids`：~5s 周期。 */
  allMidsFreshness(): FreshnessSource {
    return this.transport.freshnessOf(allMidsChannel.key(undefined));
  }

  /** `spotAssetCtxs`：节奏未实测，按事件 channel 只看连接态与失效。 */
  spotAssetCtxsFreshness(): FreshnessSource {
    return this.transport.freshnessOf(outcomeCtxsChannel.key(undefined));
  }

  subscribeL2Book(coin: string, cb: (book: L2BookSnapshot) => void): Unsubscribe {
    return this.channel(l2BookChannel, coin, cb);
  }

  subscribeAssetCtx(coin: string, cb: (ctx: OutcomeAssetCtx) => void): Unsubscribe {
    return this.channel(outcomeAssetCtxChannel, coin, cb);
  }

  /** 订阅 allMids 全量 map（供 MidsFeed 合帧写 store）。与 spot/perps 共享同一 transport key。 */
  subscribeAllMids(cb: (mids: Readonly<Record<string, string>>) => void): Unsubscribe {
    return this.channel(allMidsChannel, undefined, cb);
  }

  /**
   * 订阅全市场 spot ctx 帧（`spotAssetCtxs`），只留 outcome coin。供浏览 universe 概率 / 量 /
   * OI 实时化（SIGLA-1360）。与 `contexts/spot` 共享同一 transport key，不新开连接。
   */
  subscribeSpotAssetCtxs(cb: (ctxs: ReadonlyArray<OutcomeCtxFrameEntry>) => void): Unsubscribe {
    return this.channel(outcomeCtxsChannel, undefined, cb);
  }

  /** 订阅 spotState WS channel，推送用户余额快照（含 quoteToken 与 outcome token 持仓）。 */
  subscribeSpotClearinghouseState(
    addr: Address,
    cb: (balances: ReadonlyArray<OutcomeBalanceFields>) => void,
  ): Unsubscribe {
    return this.channel(spotStateChannel, addr, cb);
  }

  /**
   * 订阅当前挂单（openOrders channel 含全品类），过滤出 outcome coin 的单（`#` 前缀）。
   * 供 OutcomeOrderSession reconcile。
   */
  subscribeOpenOrders(
    addr: Address,
    cb: (orders: ReadonlyArray<OutcomeOpenOrder>) => void,
  ): Unsubscribe {
    return this.channel(openOrdersChannel, addr, cb);
  }

  subscribeUserFills(
    addr: Address,
    cb: (fills: ReadonlyArray<OutcomeFill>, isSnapshot: boolean) => void,
  ): Unsubscribe {
    return this.channel(userFillsChannel, addr, (batch) => cb(batch.items, batch.isSnapshot));
  }

  /** 订阅最近成交（trades）；HL 推全量快照 + 增量批，side B/A 归一化为 buy/sell。 */
  subscribeTrades(coin: string, cb: (trades: ReadonlyArray<OutcomeTrade>) => void): Unsubscribe {
    return this.channel(tradesChannel, coin, cb);
  }
}
