/**
 * SpotSubscriptionRepository — Spot context 的 WS 读 ACL。
 *
 * channel 的 key/open/decode 声明在 `spotChannels.ts`（纯 spec，decode 可单测）；本 repo 只做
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

import type {
  SpotTwapActive,
  SpotTwapHistoryEntry,
  SpotTwapSliceFillDto,
} from "../domain/account/SpotAccountDto";
import type { SpotAccountStateFields } from "../domain/account/SpotAccountState";
import type { SpotFill } from "../domain/entities/SpotFill";
import type { SpotOpenOrder } from "../domain/entities/SpotOpenOrder";
import type { SpotAssetCtx } from "../domain/SpotAssetCtx";
import {
  accountUserFillsChannel,
  activeSpotAssetCtxChannel,
  allMidsChannel,
  bboChannel,
  l2BookChannel,
  openOrdersChannel,
  spotAssetCtxsChannel,
  spotDustingChannel,
  spotStateChannel,
  tradesChannel,
  twapStatesChannel,
  userFillsChannel,
  userTwapHistoryChannel,
  userTwapSliceFillsChannel,
  type SpotBboSnapshot,
  type SpotL2BookSnapshot,
  type SpotTrade,
  type SpotUserFill,
} from "./spotChannels";

// 解码产物类型对外仍从本 repo 出口（spotMarketDataFeeds 等消费方 import 不变）。
export type { RawLevel, SpotBboSnapshot, SpotL2BookSnapshot, SpotTrade } from "./spotChannels";

export class SpotSubscriptionRepository {
  private readonly channel: ChannelSubscribe;
  private readonly transport: HyperliquidTransport;

  constructor(transport: HyperliquidTransport, client: SubscriptionClient) {
    this.transport = transport;
    this.channel = bindChannels(transport, client);
  }

  /** 订阅 allMids 全量 map（供 MidsFeed 合帧写 store）。allMids 与 perps 共享同一 transport key，不重复开连接。 */
  subscribeAllMids(cb: (mids: Readonly<Record<string, string>>) => void): Unsubscribe {
    return this.channel(allMidsChannel, undefined, cb);
  }

  /** `allMids` 的新鲜度（~5s 周期，与 perps 同 key 同一真相，ADR-0324）。 */
  allMidsFreshness(): FreshnessSource {
    return this.transport.freshnessOf(allMidsChannel.key(undefined));
  }

  /**
   * 订阅 spotState，推送与官方前端同口径的完整精度 spot 余额快照。
   * `onError` 与同文件 bbo / trades 同形（可选）：订阅被服务端拒收时不能静默——
   * webData2 下线后这条订阅死了一段时间没人发现，就是因为错误没有出口（SIGLA-702）。
   */
  subscribeSpotAccountState(
    addr: Address,
    cb: (state: SpotAccountStateFields) => void,
    onError?: (error: unknown) => void,
  ): Unsubscribe {
    return this.channel(spotStateChannel, addr, cb, onError);
  }

  /**
   * spotState 这条 raw channel 的新鲜度（ADR-0324）：时钟在 transport、按 key 一份，
   * 与 perps / vaults 订同一 key 时看到的是同一个真相。
   */
  spotAccountStateFreshness(addr: Address): FreshnessSource {
    return this.transport.freshnessOf(spotStateChannel.key(addr));
  }

  /** 订阅账户级 Spot Dusting 开关（webData3）：`true` = 参与每日粉尘兑换（HL 默认）。 */
  subscribeSpotDusting(addr: Address, cb: (enabled: boolean) => void): Unsubscribe {
    return this.channel(spotDustingChannel, addr, cb);
  }

  /** 订阅盘口（l2Book）；coin 须为 HL spot pair identifier（如 "@147"），非显示名。 */
  subscribeL2Book(coin: string, cb: (book: SpotL2BookSnapshot) => void): Unsubscribe {
    return this.channel(l2BookChannel, coin, cb);
  }

  /** `l2Book` 的新鲜度：事件 channel，只看连接态与失效（盘口超时判据归 `HlOrderBook`）。 */
  l2BookFreshness(coin: string): FreshnessSource {
    return this.transport.freshnessOf(l2BookChannel.key(coin));
  }

  /** 订阅真实最优买卖价；独立于盘口 grouping。coin 须为 HL spot pair identifier（如 "@147"）。 */
  subscribeBbo(
    coin: string,
    cb: (snapshot: SpotBboSnapshot) => void,
    onError?: (error: unknown) => void,
  ): Unsubscribe {
    return this.channel(bboChannel, coin, cb, onError);
  }

  /** `bbo` 的新鲜度：事件 channel（变化才推），只看连接态与失效。 */
  bboFreshness(coin: string): FreshnessSource {
    return this.transport.freshnessOf(bboChannel.key(coin));
  }

  /** 订阅最近成交（trades channel）；coin 须为 HL spot pair identifier（如 "@147"），非显示名。 */
  subscribeTrades(
    coin: string,
    cb: (trades: ReadonlyArray<SpotTrade>) => void,
    onError?: (error: unknown) => void,
  ): Unsubscribe {
    return this.channel(tradesChannel, coin, cb, onError);
  }

  /** `trades` 的新鲜度：事件 channel，只看连接态与失效。 */
  tradesFreshness(coin: string): FreshnessSource {
    return this.transport.freshnessOf(tradesChannel.key(coin));
  }

  /**
   * 订阅当前挂单（openOrders channel 含全品类），过滤出 spot coin 的单。
   * spot coin 通常为 `@{index}`，首个 pair 仍兼容 `BASE/QUOTE` 形态。
   */
  subscribeOpenOrders(
    addr: Address,
    cb: (orders: ReadonlyArray<SpotOpenOrder>) => void,
  ): Unsubscribe {
    return this.channel(openOrdersChannel, addr, cb);
  }

  subscribeUserFills(
    addr: Address,
    cb: (fills: ReadonlyArray<SpotUserFill>, isSnapshot: boolean) => void,
  ): Unsubscribe {
    return this.channel(userFillsChannel, addr, (batch) => cb(batch.items, batch.isSnapshot));
  }

  subscribeAccountUserFills(
    addr: Address,
    cb: (fills: ReadonlyArray<SpotFill>, isSnapshot: boolean) => void,
  ): Unsubscribe {
    return this.channel(accountUserFillsChannel, addr, (batch) =>
      cb(batch.items, batch.isSnapshot),
    );
  }

  /**
   * 订阅运行中的 TWAP（twapStates 含全品类），只回 spot 母单（每帧全量替换）。
   * 与 perps 共享同一 transport key，refcount fan-out，不重复开订阅。
   */
  subscribeTwapStates(
    addr: Address,
    cb: (active: ReadonlyArray<SpotTwapActive>) => void,
  ): Unsubscribe {
    return this.channel(twapStatesChannel, addr, cb);
  }

  /** 订阅 TWAP 历史（userTwapHistory 追加流），只回 spot 母单；isSnapshot 透传给合并逻辑。 */
  subscribeUserTwapHistory(
    addr: Address,
    cb: (entries: ReadonlyArray<SpotTwapHistoryEntry>, isSnapshot: boolean) => void,
  ): Unsubscribe {
    return this.channel(userTwapHistoryChannel, addr, ({ items, isSnapshot }) =>
      cb(items, isSnapshot),
    );
  }

  /** 订阅 TWAP 子单成交（userTwapSliceFills 追加流），只回 spot 子单。 */
  subscribeUserTwapSliceFills(
    addr: Address,
    cb: (fills: ReadonlyArray<SpotTwapSliceFillDto>, isSnapshot: boolean) => void,
  ): Unsubscribe {
    return this.channel(userTwapSliceFillsChannel, addr, ({ items, isSnapshot }) =>
      cb(items, isSnapshot),
    );
  }

  /** 订阅全量 spot ctx 快照列表（spotAssetCtxs），每次推送替换全量。元素 coin = wsCoin（如 "@1035"）。 */
  subscribeSpotAssetCtxs(cb: (ctxs: ReadonlyArray<SpotAssetCtx>) => void): Unsubscribe {
    return this.channel(spotAssetCtxsChannel, undefined, cb);
  }

  /** `spotAssetCtxs` 的新鲜度：节奏未实测，按事件 channel 只看连接态与失效。 */
  spotAssetCtxsFreshness(): FreshnessSource {
    return this.transport.freshnessOf(spotAssetCtxsChannel.key(undefined));
  }

  /** 订阅单 coin 实时 ctx（activeSpotAssetCtx）：markPx / prevDayPx / vol 等。coin 须为 wsCoin（如 "@1035"）。 */
  subscribeActiveSpotAssetCtx(coin: string, cb: (ctx: SpotAssetCtx) => void): Unsubscribe {
    return this.channel(activeSpotAssetCtxChannel, coin, cb);
  }

  /** `activeAssetCtx`（spot）的新鲜度（~1s 周期，按 2s 登记，ADR-0324）。 */
  activeSpotAssetCtxFreshness(coin: string): FreshnessSource {
    return this.transport.freshnessOf(activeSpotAssetCtxChannel.key(coin));
  }
}
