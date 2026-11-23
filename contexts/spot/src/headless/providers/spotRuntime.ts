/**
 * Spot context 运行时装配层。
 * 壳注入页面/进程级 HL realtime；本 context 不创建生产 SubscriptionClient / Transport。
 */
import type { InfoClient, SubscriptionClient } from "@nktkas/hyperliquid";

import {
  createCandleFeed,
  createHlBookSource,
  createHlOrderBookRegistry,
  MidsFeed,
  type CandleFeed,
  type HlBookGroupingPreferenceStore,
  type HlOrderBookRegistry,
  type HlRawBookSource,
  type HyperliquidTransport,
  type Network,
} from "@sigla/shared-kernel";

import { createSpotOrderBookPolicy } from "../../application/market-data/spotOrderBookPolicy";
import type { SpotMarket } from "../../domain/entities/SpotMarket";
import { SpotAccountFeed } from "../../infrastructure/account/spotAccountFeed";
import { SpotAccountRepository } from "../../infrastructure/SpotAccountRepository";
import {
  decodeSpotL2BookSnapshot,
  type SpotL2BookSnapshot,
} from "../../infrastructure/spotChannels";
import { SpotInfoRepository } from "../../infrastructure/SpotInfoRepository";
import {
  createSpotAssetCtxFeed,
  createSpotBboFeed,
  createSpotCtxsFeed,
  createSpotL2BookFeed,
  createSpotTradesFeed,
  type SpotAssetCtxFeed,
  type SpotBboFeed,
  type SpotCtxsFeed,
  type SpotL2BookFeed,
  type SpotTradesFeed,
} from "../../infrastructure/spotMarketDataFeeds";
import { SpotSubscriptionRepository } from "../../infrastructure/SpotSubscriptionRepository";

export interface SpotRuntime {
  readonly network: Network;
  /** 设备侧在线判据（ADR-0187 决策 5）：离线时下单提交不调写口，直接回 `notSent` 回执。 */
  readonly isOnline: () => boolean;
  readonly info: SpotInfoRepository;
  readonly account: SpotAccountRepository;
  /** 用户 spot 余额帧（spotState WS + HTTP 兜底）；写后回读也走它的 `refresh`。 */
  readonly accountFeed: SpotAccountFeed;
  readonly sub: SpotSubscriptionRepository;
  readonly candles: CandleFeed;
  readonly trades: SpotTradesFeed;
  readonly midsFeed: MidsFeed;
  readonly assetCtxFeed: SpotAssetCtxFeed;
  /** 全市场 ctx 帧（spotAssetCtxs）；估值与市场列表共用一份订阅。 */
  readonly ctxsFeed: SpotCtxsFeed;
  /** 独立真实 BBO feed；Spread 不受 l2Book grouping 影响。 */
  readonly bboFeed: SpotBboFeed;
  /** 不分组的 full-precision l2Book；只喂下单票的市价吃档滑点估算（盘口视图走 `orderBooks`）。 */
  readonly l2Feed: SpotL2BookFeed;
  /** HL 原生服务端 grouping 的 cohesive Spot Orderbook registry。 */
  readonly orderBooks: HlOrderBookRegistry<SpotMarket, SpotL2BookSnapshot>;
}

export interface SpotRuntimeDeps {
  readonly infoClient: InfoClient;
  readonly subscriptionClient: SubscriptionClient;
  readonly transport: HyperliquidTransport;
  readonly rawBookSource: HlRawBookSource;
  readonly network: Network;
  readonly orderBookPreferences: HlBookGroupingPreferenceStore;
  /** 壳注入的设备在线信号（web `navigator.onLine`、mobile netinfo 经 React Query `onlineManager`）。 */
  readonly isOnline: () => boolean;
  /**
   * 公共行情 feed 的零引用宽限期（见 `CoinFeedOptions.graceMs`），默认 `0`＝零引用即退订。
   * 生产壳传 `PUBLIC_FEED_GRACE_MS`；测试默认留 0，「卸载即退订」这条不变量照旧可断言。
   */
  readonly publicFeedGraceMs?: number | undefined;
}

export function createSpotRuntime(deps: SpotRuntimeDeps): SpotRuntime {
  const publicFeed = { graceMs: deps.publicFeedGraceMs };
  const sub = new SpotSubscriptionRepository(deps.transport, deps.subscriptionClient);
  const info = new SpotInfoRepository(deps.infoClient, deps.network);
  const account = new SpotAccountRepository(deps.infoClient);
  return {
    network: deps.network,
    isOnline: deps.isOnline,
    info,
    account,
    accountFeed: new SpotAccountFeed({
      subscribe: (address, cb, onError) => sub.subscribeSpotAccountState(address, cb, onError),
      freshness: (address) => sub.spotAccountStateFreshness(address),
      load: (address) => account.getSpotAccountState(address),
      network: deps.network,
    }),
    sub,
    candles: createCandleFeed({
      infoClient: deps.infoClient,
      subscriptionClient: deps.subscriptionClient,
      transport: deps.transport,
    }),
    trades: createSpotTradesFeed(
      sub,
      (coin, signal) => info.getRecentTrades(coin, signal),
      publicFeed,
    ),
    midsFeed: new MidsFeed((cb) => sub.subscribeAllMids(cb), sub.allMidsFreshness()),
    assetCtxFeed: createSpotAssetCtxFeed(sub, publicFeed),
    ctxsFeed: createSpotCtxsFeed(sub),
    bboFeed: createSpotBboFeed(
      sub,
      (coin, signal) => info.getBboSnapshot(coin, signal),
      publicFeed,
    ),
    l2Feed: createSpotL2BookFeed(sub, publicFeed),
    orderBooks: createHlOrderBookRegistry({
      scheduleDisplay: true,
      policy: createSpotOrderBookPolicy(deps.network),
      source: createHlBookSource<SpotL2BookSnapshot>({
        rawSource: deps.rawBookSource,
        decode: (raw, request) => decodeSpotL2BookSnapshot(raw, request.rawCoin),
      }),
      preferences: deps.orderBookPreferences,
    }),
  };
}
