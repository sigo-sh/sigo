import type { InfoClient, SubscriptionClient } from "@nktkas/hyperliquid";

import {
  createCandleFeed,
  createHlBookSource,
  createHlOrderBookRegistry,
  defineCoinFeed,
  MidsFeed,
  type Address,
  type CandleFeed,
  type CoinFeed,
  type HlBookGroupingPreferenceStore,
  type HlOrderBookRegistry,
  type HlRawBookSource,
  type HyperliquidTransport,
  type Network,
} from "@sigla/shared-kernel";

import { createOutcomeOrderBookPolicy } from "../../application/market-data/outcomeOrderBookPolicy";
import type { OutcomeMarket } from "../../domain/entities/OutcomeMarket";
import { OutcomeOrderSession } from "../../domain/order/OutcomeOrderSession";
import { OutcomeAccountRepository } from "../../infrastructure/OutcomeAccountRepository";
import {
  createOutcomeAssetCtxFeed,
  type OutcomeAssetCtxState,
} from "../../infrastructure/outcomeAssetCtxFeed";
import {
  decodeOutcomeL2BookSnapshot,
  type L2BookSnapshot,
} from "../../infrastructure/outcomeChannels";
import { createCryptoCloidGenerator } from "../../infrastructure/outcomeCloidGenerator";
import { createOutcomeCtxsFeed, type OutcomeCtxsFeed } from "../../infrastructure/outcomeCtxsFeed";
import { OutcomeInfoRepository } from "../../infrastructure/OutcomeInfoRepository";
import { OutcomeSubscriptionRepository } from "../../infrastructure/OutcomeSubscriptionRepository";

export interface OutcomeRuntime {
  readonly network: Network;
  /** 设备侧在线判据（ADR-0187 决策 5）：离线时下单 / 平仓不调写口，直接回 `notSent` 回执。 */
  readonly isOnline: () => boolean;
  readonly orderSessionFor: (address: Address) => OutcomeOrderSession;
  readonly info: OutcomeInfoRepository;
  readonly account: OutcomeAccountRepository;
  readonly sub: OutcomeSubscriptionRepository;
  readonly candles: CandleFeed;
  readonly midsFeed: MidsFeed;
  readonly ctxsFeed: OutcomeCtxsFeed;
  readonly rawBooks: CoinFeed<{ readonly snapshot: L2BookSnapshot | undefined }>;
  readonly assetCtx: CoinFeed<OutcomeAssetCtxState>;
  readonly orderBooks: HlOrderBookRegistry<OutcomeMarket, L2BookSnapshot>;
}

export interface OutcomeRuntimeDeps {
  readonly infoClient: InfoClient;
  readonly subscriptionClient: SubscriptionClient;
  readonly transport: HyperliquidTransport;
  readonly rawBookSource: HlRawBookSource;
  readonly network: Network;
  readonly orderBookPreferences: HlBookGroupingPreferenceStore;
  /** 壳注入的设备在线信号（web `navigator.onLine`、mobile netinfo 经 React Query `onlineManager`）。 */
  readonly isOnline: () => boolean;
}

export function createOutcomeRuntime(deps: OutcomeRuntimeDeps): OutcomeRuntime {
  // 会话归网络 runtime + master account，跨市场卸载后仍保留 unknown 提交门。
  const sessions = new Map<string, OutcomeOrderSession>();
  const sub = new OutcomeSubscriptionRepository(deps.transport, deps.subscriptionClient);
  return {
    network: deps.network,
    isOnline: deps.isOnline,
    orderSessionFor: (address) => {
      const key = address.toLowerCase();
      let session = sessions.get(key);
      if (!session) {
        session = new OutcomeOrderSession({ cloidGen: createCryptoCloidGenerator() });
        sessions.set(key, session);
      }
      return session;
    },
    info: new OutcomeInfoRepository(deps.infoClient),
    account: new OutcomeAccountRepository(deps.infoClient),
    sub,
    assetCtx: createOutcomeAssetCtxFeed(
      (coin, push) => sub.subscribeAssetCtx(coin, push),
      (coin) => sub.assetCtxFreshness(coin),
    ),
    candles: createCandleFeed({
      infoClient: deps.infoClient,
      subscriptionClient: deps.subscriptionClient,
      transport: deps.transport,
    }),
    midsFeed: new MidsFeed((cb) => sub.subscribeAllMids(cb), sub.allMidsFreshness()),
    ctxsFeed: createOutcomeCtxsFeed(
      (cb) => sub.subscribeSpotAssetCtxs(cb),
      sub.spotAssetCtxsFreshness(),
    ),
    // Spread 独立保留 full l2Book，避免分组后的展示档污染最优报价。
    rawBooks: defineCoinFeed<L2BookSnapshot, { readonly snapshot: L2BookSnapshot | undefined }>({
      mode: "latest",
      initial: () => ({ snapshot: undefined }),
      subscribe: (coin, push) => sub.subscribeL2Book(coin, push),
      freshness: (coin) => sub.l2BookFreshness(coin),
      reduce: (snapshot) => ({ snapshot }),
    }),
    orderBooks: createHlOrderBookRegistry({
      policy: createOutcomeOrderBookPolicy(deps.network),
      source: createHlBookSource<L2BookSnapshot>({
        rawSource: deps.rawBookSource,
        decode: (raw, request) => decodeOutcomeL2BookSnapshot(raw, request.rawCoin),
      }),
      preferences: deps.orderBookPreferences,
    }),
  };
}
