/**
 * PerpsSubscriptionRepository — Perps context 的 WS 读 ACL。
 *
 * 经 shared-kernel `HyperliquidTransport`（线缆层 refcount）订各行情 channel，解码成本 context
 * 的 domain event。channel 的 key/open/decode 声明在 `perpsChannels.ts`（纯 spec，decode 可单测）；
 * 本 repo 只做「spec + args → 公开 cb」分派，`bindChannels` 收编 transport.shared + 过滤仪式。
 *
 * 例外：`subscribeAccountSummary` 是 perp+spot 两 channel 的跨帧合并（非单 channel decode），
 * 保留手写。
 */
import type { SubscriptionClient } from "@nktkas/hyperliquid";

import {
  bindChannels,
  clearinghouseStateKey,
  combineFreshness,
  spotStateKey,
  type Address,
  type ChannelSubscribe,
  type FreshnessSource,
  type HyperliquidTransport,
  type Unsubscribe,
} from "@sigla/shared-kernel";

import type {
  OpenOrder,
  TwapActive,
  TwapHistoryEntry,
  UserFill,
  UserFunding,
} from "../domain/entities/AccountDto";
import {
  accountSummaryFromAccountState,
  type AccountSummary,
} from "../domain/entities/AccountSummary";
import type { AssetCtx } from "../domain/entities/AssetCtx";
import type { PerpsDexAccountRiskSlice } from "../domain/entities/PerpsAccountRiskSlice";
import type { PerpsDexPositionsSlice } from "../domain/entities/PerpsDexPositions";
import type { TradeCapacity } from "../domain/entities/TradeCapacity";
import {
  mapAccountState,
  type SdkClearinghouseState,
  type SdkSpotClearinghouseState,
} from "./accountMappers";
import {
  createPerpsDexAccountRiskDecoder,
  type SdkAllDexsClearinghouseStates,
} from "./all-dexs-clearinghouse/perpsDexAccountRiskFrames";
import {
  createPerpsDexPositionsDecoder,
  type SdkAllDexsClearinghouseStatesFull,
} from "./all-dexs-clearinghouse/perpsDexPositionsFrames";
import type { AllDexsAssetCtxsFrame } from "./realtime/allDexsAssetCtxs";
import {
  activeAssetDataChannel,
  allDexsAssetCtxsChannel,
  allMidsChannel,
  assetCtxChannel,
  bboChannel,
  l2BookChannel,
  openOrdersChannel,
  tradesChannel,
  twapStatesChannel,
  userFillsChannel,
  userFundingsChannel,
  userTwapHistoryChannel,
  userTwapSliceFillsChannel,
  type BboSnapshot,
  type L2BookSnapshot,
  type PerpTrade,
} from "./realtime/perpsChannels";

/** `allDexsClearinghouseState` 一帧的两份切片解码产物。 */
export interface AllDexsClearinghouseFrame {
  readonly risk: ReadonlyArray<PerpsDexAccountRiskSlice>;
  /** 只含有持仓的 DEX。 */
  readonly positions: ReadonlyArray<PerpsDexPositionsSlice>;
}

// 解码产物类型对外仍从本 repo 出口（marketDataFeeds 等消费方 import 不变）。
export type { BboSnapshot, L2BookSnapshot, PerpTrade, RawLevel } from "./realtime/perpsChannels";

/** `allDexsClearinghouseState` 的 transport key；订阅与新鲜度必须是同一个 key。 */
function allDexsClearinghouseKey(addr: Address): string {
  return `allDexsClearinghouseState:${addr}`;
}

export class PerpsSubscriptionRepository {
  private readonly transport: HyperliquidTransport;
  private readonly client: SubscriptionClient;
  private readonly channel: ChannelSubscribe;

  constructor(transport: HyperliquidTransport, client: SubscriptionClient) {
    this.transport = transport;
    this.client = client;
    this.channel = bindChannels(transport, client);
  }

  /**
   * 订阅 allMids 全量 map（供 MidsFeed 合帧写 store）。`dex` 缺省订主 DEX；
   * 传 builder-deployed（HIP-3）dex 名字时单独一条订阅（SIGLA-1224）。
   */
  subscribeAllMids(
    cb: (mids: Readonly<Record<string, string>>) => void,
    dex?: string,
  ): Unsubscribe {
    return this.channel(allMidsChannel, dex, cb);
  }

  /** `allMids`（`dex` 同 {@link subscribeAllMids}）这条 raw channel 的新鲜度（~5s 周期，ADR-0324）。 */
  allMidsFreshness(dex?: string): FreshnessSource {
    return this.transport.freshnessOf(allMidsChannel.key(dex));
  }

  /** 订阅盘口（l2Book）；解码为 bids/asks RawLevel。 */
  subscribeL2Book(coin: string, cb: (book: L2BookSnapshot) => void): Unsubscribe {
    return this.channel(l2BookChannel, coin, cb);
  }

  /** `l2Book` 的新鲜度：事件 channel，只看连接态与失效（盘口超时判据归 `HlOrderBook`）。 */
  l2BookFreshness(coin: string): FreshnessSource {
    return this.transport.freshnessOf(l2BookChannel.key(coin));
  }

  /** 订阅真实最优买卖价；独立于盘口 grouping。 */
  subscribeBbo(
    coin: string,
    cb: (snapshot: BboSnapshot) => void,
    onError?: (error: unknown) => void,
  ): Unsubscribe {
    return this.channel(bboChannel, coin, cb, onError);
  }

  /** `bbo` 的新鲜度：事件 channel（变化才推），只看连接态与失效。 */
  bboFreshness(coin: string): FreshnessSource {
    return this.transport.freshnessOf(bboChannel.key(coin));
  }

  /** 订阅最近成交（trades）；buy/sell 归一化。 */
  subscribeTrades(
    coin: string,
    cb: (trades: ReadonlyArray<PerpTrade>) => void,
    onError?: (error: unknown) => void,
  ): Unsubscribe {
    return this.channel(tradesChannel, coin, cb, onError);
  }

  /** `trades` 的新鲜度：事件 channel，只看连接态与失效。 */
  tradesFreshness(coin: string): FreshnessSource {
    return this.transport.freshnessOf(tradesChannel.key(coin));
  }

  /** 订阅单市场实时 ctx（activeAssetCtx）：markPx / funding / OI / 24h vol 等。 */
  subscribeAssetCtx(coin: string, cb: (ctx: AssetCtx) => void): Unsubscribe {
    return this.channel(assetCtxChannel, coin, cb);
  }

  /** `activeAssetCtx` 的新鲜度（~1s 周期，按 2s 登记，ADR-0324）。 */
  assetCtxFreshness(coin: string): FreshnessSource {
    return this.transport.freshnessOf(assetCtxChannel.key(coin));
  }

  /** 订阅全部 perp dex 的 ctx 全量快照（allDexsAssetCtxs，约 15s 一帧；ADR-0152）。 */
  subscribeAllDexsAssetCtxs(cb: (frame: AllDexsAssetCtxsFrame) => void): Unsubscribe {
    return this.channel(allDexsAssetCtxsChannel, undefined, cb);
  }

  /** `allDexsAssetCtxs` 的新鲜度：节奏未实测，按事件 channel 只看连接态与失效。 */
  allDexsAssetCtxsFreshness(): FreshnessSource {
    return this.transport.freshnessOf(allDexsAssetCtxsChannel.key(undefined));
  }

  /**
   * 订阅逐方向额度（activeAssetData）：单 (user, coin) 的 Available / Max，服务端按买卖两侧各一份。
   * 它是下单区 Available / Max / 滑杆分母的唯一真相源（SIGLA-70）。
   */
  subscribeTradeCapacity(
    user: Address,
    coin: string,
    cb: (capacity: TradeCapacity) => void,
  ): Unsubscribe {
    return this.channel(activeAssetDataChannel, { user, coin }, cb);
  }

  /** `activeAssetData` 的新鲜度（~5s 周期，ADR-0324）。 */
  tradeCapacityFreshness(user: Address, coin: string): FreshnessSource {
    return this.transport.freshnessOf(activeAssetDataChannel.key({ user, coin }));
  }

  // —— 账户数据 channel（ADR-0015 #05；选型见 #04 FINDINGS）——
  // 解码复用 accountMappers，产出与 `PerpsInfoRepository` 轮询 query 完全同形的 DTO（供 UI 桥接 setQueryData）。

  /**
   * 订阅账户摘要：perp `clearinghouseState` + spot `spotState` 两 channel 内部合并（unified 口径，
   * 同 getAccountState）。任一侧推送即以「上次另一侧」重算 AccountSummary；perp 未到则不发
   * （summary 必须有 perp 维度）。spot 缺省时 AccountSummary 回退纯 perp 口径（mapAccountState 容许）。
   *
   * 复合 channel（跨帧合并两源），非单 channel decode，故不走 `channel` 分派，手写保留。
   *
   * 🔴 spot 帧到达时以旧 perp 重发是**载荷**行为，不是健康信号：新鲜度看
   * {@link accountSummaryFreshness}（两路最差态），spot 帧续不了 perp 的命（ADR-0324，SIG-64）。
   */
  subscribeAccountSummary(
    addr: Address,
    cb: (summary: AccountSummary) => void,
    onError?: (error: unknown) => void,
  ): Unsubscribe {
    let lastPerp: SdkClearinghouseState | undefined;
    let lastSpot: SdkSpotClearinghouseState | undefined;
    const emitMerged = () => {
      if (!lastPerp) return; // 需 perp 侧才能成 summary
      cb(accountSummaryFromAccountState(mapAccountState(addr, lastPerp, lastSpot)));
    };
    const unsubPerp = this.transport.shared(
      clearinghouseStateKey(addr),
      (emit, options) =>
        this.client.clearinghouseState({ user: addr }, (data) => emit(data), options),
      (raw) => {
        const p = (raw as { clearinghouseState?: SdkClearinghouseState }).clearinghouseState;
        if (p) {
          lastPerp = p;
          emitMerged();
        }
      },
      onError,
    );
    const unsubSpot = this.transport.shared(
      spotStateKey(addr),
      (emit, options) => this.client.spotState({ user: addr }, (data) => emit(data), options),
      (raw) => {
        const p = (raw as { spotState?: SdkSpotClearinghouseState }).spotState;
        if (p) {
          lastSpot = p;
          emitMerged();
        }
      },
      onError,
    );
    return () => {
      unsubPerp();
      unsubSpot();
    };
  }

  /**
   * 订阅所有 Perp DEX 的 clearinghouse 快照（`allDexsClearinghouseState`），一帧同时解码为风险切片
   * 与持仓切片（SIGLA-909 / SIGLA-910）。
   *
   * 唯一消费方是按地址共享的 `allDexsClearinghouseFeed`（SIGLA-1443），它保证同地址只挂一份订阅，
   * 故解码器随订阅生命周期一份即可。🔒 交出的数组身份只随对应切片的 wire 数据变（见两个解码器）。
   */
  subscribeAllDexsClearinghouseState(
    addr: Address,
    cb: (frame: AllDexsClearinghouseFrame) => void,
    onError?: (error: unknown) => void,
  ): Unsubscribe {
    const decodeRisk = createPerpsDexAccountRiskDecoder();
    const decodePositions = createPerpsDexPositionsDecoder(addr);
    return this.transport.shared(
      allDexsClearinghouseKey(addr),
      (emit, options) =>
        this.client.allDexsClearinghouseState({ user: addr }, (data) => emit(data), options),
      (raw) => {
        // 两个解码器各读自己那份 wire 字段子集，同一个 raw 帧两者兼容。
        const states = (
          raw as {
            readonly clearinghouseStates?: SdkAllDexsClearinghouseStatesFull &
              SdkAllDexsClearinghouseStates;
          }
        ).clearinghouseStates;
        if (states === undefined) return;
        cb({ risk: decodeRisk(states), positions: decodePositions(states) });
      },
      onError,
    );
  }

  /** `allDexsClearinghouseState` 这条 raw channel 的新鲜度（transport 按 key 计时，ADR-0324）。 */
  allDexsClearinghouseStateFreshness(addr: Address): FreshnessSource {
    return this.transport.freshnessOf(allDexsClearinghouseKey(addr));
  }

  /** 账户摘要的新鲜度：`clearinghouseState` 与 `spotState` 两条 raw key 的最差态（ADR-0324 决定 2）。 */
  accountSummaryFreshness(addr: Address): FreshnessSource {
    return combineFreshness(
      this.transport.freshnessOf(clearinghouseStateKey(addr)),
      this.transport.freshnessOf(spotStateKey(addr)),
    );
  }

  /** 订阅当前挂单（openOrders）；解码为 OpenOrder DTO（与 getOpenOrders 同形）。 */
  subscribeOpenOrders(
    addr: Address,
    cb: (orders: ReadonlyArray<OpenOrder>) => void,
    onError?: (error: unknown) => void,
  ): Unsubscribe {
    return this.channel(openOrdersChannel, addr, cb, onError);
  }

  /** `openOrders` 这条 raw channel 的新鲜度（~5s 周期，transport 按 key 计时）。 */
  openOrdersFreshness(addr: Address): FreshnessSource {
    return this.transport.freshnessOf(openOrdersChannel.key(addr));
  }

  /**
   * 订阅成交（userFills，追加流）；解码为 UserFill DTO。首条 `isSnapshot:true` 为全量快照，
   * 后续为增量——`isSnapshot` 透传给消费方决定替换 or 追加去重。
   */
  subscribeUserFills(
    addr: Address,
    cb: (fills: ReadonlyArray<UserFill>, isSnapshot: boolean) => void,
    onError?: (error: unknown) => void,
  ): Unsubscribe {
    return this.channel(userFillsChannel, addr, (m) => cb(m.items, m.isSnapshot), onError);
  }

  /** `userFills` 这条 raw channel 的新鲜度（事件 channel：只看连接态与失效）。 */
  userFillsFreshness(addr: Address): FreshnessSource {
    return this.transport.freshnessOf(userFillsChannel.key(addr));
  }

  /**
   * 订阅资金费结算（userFundings，追加流）；解码为 UserFunding DTO。
   * funding 是不可变 append-only 账本（结算后永不变），快照与增量对消费方等价——
   * 一律并集合并即可，故不透传 `isSnapshot`（对比 userFills 需要快照替换语义）。
   */
  subscribeUserFundings(
    addr: Address,
    cb: (fundings: ReadonlyArray<UserFunding>) => void,
    onError?: (error: unknown) => void,
  ): Unsubscribe {
    return this.channel(userFundingsChannel, addr, cb, onError);
  }

  /** `userFundings` 这条 raw channel 的新鲜度（事件 channel）。 */
  userFundingsFreshness(addr: Address): FreshnessSource {
    return this.transport.freshnessOf(userFundingsChannel.key(addr));
  }

  /**
   * 订阅 Active TWAP 状态（twapStates）；每帧全量推送 `states: [twapId, state][]` → TwapActive[]。
   * 全量替换语义（非追加流），无 isSnapshot 区分。
   */
  subscribeTwapStates(
    addr: Address,
    cb: (active: ReadonlyArray<TwapActive>) => void,
    onError?: (error: unknown) => void,
  ): Unsubscribe {
    return this.channel(twapStatesChannel, addr, cb, onError);
  }

  /** `twapStates` 这条 raw channel 的新鲜度（~5s 周期 channel，节奏表登记 `PERIODIC_5S`）。 */
  twapStatesFreshness(addr: Address): FreshnessSource {
    return this.transport.freshnessOf(twapStatesChannel.key(addr));
  }

  /**
   * 订阅 TWAP 历史（userTwapHistory，追加流）；首帧 `isSnapshot:true` 全量，后续增量。
   * `isSnapshot` 透传给消费方决定替换 or 追加去重（对齐 userFills）。
   */
  subscribeUserTwapHistory(
    addr: Address,
    cb: (history: ReadonlyArray<TwapHistoryEntry>, isSnapshot: boolean) => void,
  ): Unsubscribe {
    return this.channel(userTwapHistoryChannel, addr, (m) => cb(m.items, m.isSnapshot));
  }

  /**
   * 订阅 TWAP 子单成交（userTwapSliceFills，追加流）；取 `.fill` 归一为 UserFill。
   * 首帧 `isSnapshot:true` 全量，后续增量；透传 isSnapshot（对齐 userFills 合并语义）。
   */
  subscribeUserTwapSliceFills(
    addr: Address,
    cb: (fills: ReadonlyArray<UserFill>, isSnapshot: boolean) => void,
  ): Unsubscribe {
    return this.channel(userTwapSliceFillsChannel, addr, (m) => cb(m.items, m.isSnapshot));
  }
}
