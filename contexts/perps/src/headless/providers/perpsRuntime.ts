/**
 * Perps context 的运行时装配层。
 *
 * 壳通过 Provider 注入页面/进程级 HL realtime；本 context 只组装自己的 repository 与 feed，
 * 不创建生产 SubscriptionClient / HyperliquidTransport。
 *
 * 生命周期契约（ADR-0019）：网络是页面生命周期常量（切网走整页 reload），Provider 与页面同寿。
 */
import type { InfoClient, SubscriptionClient } from "@nktkas/hyperliquid";

import {
  createCandleFeed,
  createHlBookSource,
  createHlOrderBookRegistry,
  MidsFeed,
  type CandleFeed,
  type CoinFeed,
  type HlBookGroupingPreferenceStore,
  type HlOrderBookRegistry,
  type HlRawBookSource,
  type HyperliquidTransport,
  type Network,
  type SeededTradesFeed,
} from "@sigla/shared-kernel";

import { createPerpsOrderBookPolicy } from "../../application/market-data/perpsOrderBookPolicy";
import { MarketFundingHistoryQuery } from "../../application/market/MarketFundingHistoryQuery";
import type { PerpMarket } from "../../domain/entities/PerpMarket";
import {
  createPerpsAccountFeeds,
  type PerpsAccountFeeds,
} from "../../infrastructure/account/perpsAccountFeeds";
import {
  createAllDexsClearinghouseFeed,
  type AllDexsClearinghouseFeed,
} from "../../infrastructure/all-dexs-clearinghouse/allDexsClearinghouseFeed";
import { PerpsInfoRepository } from "../../infrastructure/PerpsInfoRepository";
import { PerpsSubscriptionRepository } from "../../infrastructure/PerpsSubscriptionRepository";
import {
  createAllAssetCtxsFeed,
  createAssetCtxFeed,
  createBboFeed,
  createL2BookFeed,
  createTradesFeed,
  type AllAssetCtxsState,
  type AssetCtxState,
  type BboState,
  type L2BookState,
  type TradesState,
} from "../../infrastructure/realtime/marketDataFeeds";
import {
  decodeL2BookSnapshot,
  type L2BookSnapshot,
} from "../../infrastructure/realtime/perpsChannels";
import {
  createTradeCapacityFeed,
  type TradeCapacityState,
} from "../../infrastructure/realtime/tradeCapacityFeed";
import { createPerpsExchangeBundles, type PerpsExchangeBundles } from "./perpsExchangeBundles";

export interface PerpsRuntime {
  readonly network: Network;
  /** 设备侧在线判据（ADR-0187 决策 5）：离线时下单提交不调 writer，直接回 `notSent` 回执。 */
  readonly isOnline: () => boolean;
  readonly info: PerpsInfoRepository;
  readonly marketFundingHistory: MarketFundingHistoryQuery;
  readonly sub: PerpsSubscriptionRepository;
  /** 壳共享 realtime 上的领域中立 candle feed。 */
  readonly candles: CandleFeed;
  /** allMids 行情层 store（ADR-0015 ②层，主 DEX）；UI 经 useMarketMid 消费。 */
  readonly mids: MidsFeed;
  /**
   * 按 builder-deployed（HIP-3）dex 名字惰性建一份专属 MidsFeed（SIGLA-1224）：主 DEX 的
   * `allMids` 推送不含这些 dex 的币种（HL `dex` 缺省即第一个 perp dex），要单独一条
   * `allMids(dex)` 订阅。实例按 dex 名字缓存、引用稳定；底层订阅仍走共享 transport
   * refcount（同 dex 多消费者只开一条 WS 订阅，不重复开连接）。主 DEX coin 走 `mids`。
   */
  readonly dexMids: (dex: string) => MidsFeed;
  /** l2Book per-coin 行情层 feed；UI 经 useOrderBook 消费。 */
  readonly l2: CoinFeed<L2BookState>;
  /** 独立真实 BBO feed；Chase / Spread 不受 l2Book grouping 影响。 */
  readonly bbo: CoinFeed<BboState>;
  /** HL 原生服务端 grouping 的 cohesive Perps Orderbook registry。 */
  readonly orderBooks: HlOrderBookRegistry<PerpMarket, L2BookSnapshot>;
  /** trades per-coin 行情层 feed（含写侧 lastPx/direction）；UI 经 useRecentTrades / useLastPriceChange 消费。 */
  readonly trades: SeededTradesFeed<TradesState>;
  /** activeAssetCtx per-coin 行情层 feed；UI 经 useAssetCtx / useMarkPrice 消费。 */
  readonly assetCtx: CoinFeed<AssetCtxState>;
  /** 全 perp dex 的 ctx（allDexsAssetCtxs 单订阅，常量 key）；UI 经 useAllAssetCtxs 消费（ADR-0152）。 */
  readonly allAssetCtxs: CoinFeed<AllAssetCtxsState>;
  /** activeAssetData per-(user, coin) feed：逐方向 Available / Max；UI 经 useTradeCapacity 消费。 */
  readonly tradeCapacity: CoinFeed<TradeCapacityState>;
  /**
   * allDexsClearinghouseState per-user 账户帧（风险切片 + 持仓切片，SIGLA-1443）；UI 经
   * usePerpsAccountRisk / usePerpsDexPositions 消费，晚挂载的读同步拿到最新帧。
   */
  readonly allDexsClearinghouse: AllDexsClearinghouseFeed;
  /** 写面装配缓存：按 TradingSigner 实例一份 `{ repo, session, writer }`（ADR-0323 §4）。 */
  readonly exchangeBundles: PerpsExchangeBundles;
  /**
   * 账户五条链（摘要 / 挂单 / 成交 / funding / Active TWAP）的按地址 feed（SIG-64）；UI 经
   * `useAccountSummary` / `useOpenOrders` / `useUserFills` / `useFundingHistory` / `useTwapStates` 消费，
   * 下单票据等业务持有者读接收层。
   */
  readonly account: PerpsAccountFeeds;
}

export interface PerpsRuntimeDeps {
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

/** 纯工厂：按依赖组装一份 runtime（生产与测试共用同一装配逻辑，不分叉）。 */
export function createPerpsRuntime(deps: PerpsRuntimeDeps): PerpsRuntime {
  const sub = new PerpsSubscriptionRepository(deps.transport, deps.subscriptionClient);
  const info = new PerpsInfoRepository(deps.infoClient);
  const publicFeed = { graceMs: deps.publicFeedGraceMs };
  const dexMidsRegistry = new Map<string, MidsFeed>();
  const dexMids = (dex: string): MidsFeed => {
    let feed = dexMidsRegistry.get(dex);
    if (feed === undefined) {
      feed = new MidsFeed((cb) => sub.subscribeAllMids(cb, dex), sub.allMidsFreshness(dex));
      dexMidsRegistry.set(dex, feed);
    }
    return feed;
  };
  return {
    network: deps.network,
    isOnline: deps.isOnline,
    info,
    marketFundingHistory: new MarketFundingHistoryQuery(info),
    sub,
    candles: createCandleFeed({
      infoClient: deps.infoClient,
      subscriptionClient: deps.subscriptionClient,
      transport: deps.transport,
    }),
    mids: new MidsFeed((cb) => sub.subscribeAllMids(cb), sub.allMidsFreshness()),
    dexMids,
    l2: createL2BookFeed(sub, publicFeed),
    bbo: createBboFeed(sub, (coin, signal) => info.getBboSnapshot(coin, signal), publicFeed),
    orderBooks: createHlOrderBookRegistry({
      scheduleDisplay: true,
      policy: createPerpsOrderBookPolicy(deps.network),
      source: createHlBookSource<L2BookSnapshot>({
        rawSource: deps.rawBookSource,
        decode: (raw, request) => decodeL2BookSnapshot(raw, request.rawCoin),
      }),
      preferences: deps.orderBookPreferences,
    }),
    trades: createTradesFeed(sub, (coin, signal) => info.getRecentTrades(coin, signal), publicFeed),
    assetCtx: createAssetCtxFeed(sub, publicFeed),
    allAssetCtxs: createAllAssetCtxsFeed(sub, publicFeed),
    // tradeCapacity 是 (user, coin) 复合键的账户维度 feed：不给宽限期，注销后不该替旧身份挂着订阅。
    tradeCapacity: createTradeCapacityFeed(sub),
    exchangeBundles: createPerpsExchangeBundles(sub),
    allDexsClearinghouse: createAllDexsClearinghouseFeed({
      subscribe: (address, push, onError) =>
        sub.subscribeAllDexsClearinghouseState(address, push, onError),
      freshness: (address) => sub.allDexsClearinghouseStateFreshness(address),
      loadDex: (address, dex) => info.getPerpDexClearinghouseState(address, dex),
    }),
    account: createPerpsAccountFeeds({ sub, info }),
  };
}
