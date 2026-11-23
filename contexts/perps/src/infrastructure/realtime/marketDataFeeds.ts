/**
 * marketDataFeeds — l2Book / trades / assetCtx 三个 per-coin 行情层 feed 与全 dex ctx feed
 * 的装配工厂（ADR-0015 ②层）。
 *
 * - l2Book / assetCtx：快照语义 → `createRafLatest`（一帧多推取最新，中间帧可丢）
 * - trades：追加流 → `createRafAppend`（一帧内 buffer 累积，flush 一批不丢条），
 *   并在**写侧**派生 `lastPx` / `direction`（每帧算一次；订阅这俩标量的组件
 *   不再为整张成交列表重渲）
 */
import {
  createSeededTradesFeed,
  defineCoinFeed,
  type CoinFeed,
  type SeededTradesFeed,
  type SeededTradesStatus,
} from "@sigla/shared-kernel";

import type { AssetCtx } from "../../domain/entities/AssetCtx";
import type {
  BboSnapshot,
  L2BookSnapshot,
  PerpsSubscriptionRepository,
  PerpTrade,
} from "../PerpsSubscriptionRepository";
import { reuseUnchangedAssetCtxs, type AllDexsAssetCtxsFrame } from "./allDexsAssetCtxs";

/** 公共行情 feed 的零引用宽限期（见 `CoinFeedOptions.graceMs`）；由 runtime 装配层注入。 */
export interface PublicFeedOptions {
  readonly graceMs?: number | undefined;
}

// ---------------------------------------------------------------------------
// l2Book
// ---------------------------------------------------------------------------

export interface L2BookState {
  readonly snapshot: L2BookSnapshot | undefined;
}

export function createL2BookFeed(
  sub: PerpsSubscriptionRepository,
  { graceMs }: PublicFeedOptions = {},
): CoinFeed<L2BookState> {
  return defineCoinFeed<L2BookSnapshot, L2BookState>({
    mode: "latest",
    graceMs,
    initial: () => ({ snapshot: undefined }),
    subscribe: (coin, push) => sub.subscribeL2Book(coin, push),
    freshness: (coin) => sub.l2BookFreshness(coin),
    reduce: (snapshot) => ({ snapshot }),
  });
}

// ---------------------------------------------------------------------------
// bbo
// ---------------------------------------------------------------------------

export interface BboState {
  readonly snapshot: BboSnapshot | undefined;
}

/** `undefined` = 无可信 BBO（订阅失败）；消费方据此回落 unavailable，不留住陈旧数字。 */
type BboMessage = BboSnapshot | undefined;

/**
 * HL `bbo` channel 只在 BBO 变化时推帧、订阅时不给快照，冷门 perp / HIP-3 dex 可能长时间空着；
 * 故订阅同时拉一次 full-precision l2Book 首档补种子，WS 首帧一到就不再采用种子。
 */
export function createBboFeed(
  sub: PerpsSubscriptionRepository,
  loadBboSnapshot: (coin: string, signal: AbortSignal) => Promise<BboSnapshot | undefined>,
  { graceMs }: PublicFeedOptions = {},
): CoinFeed<BboState> {
  return defineCoinFeed<BboMessage, BboState>({
    mode: "latest",
    graceMs,
    initial: () => ({ snapshot: undefined }),
    subscribe: (coin, push) => {
      let live = false;
      let released = false;
      const seedAbort = new AbortController();
      const off = sub.subscribeBbo(
        coin,
        (snapshot) => {
          live = true;
          push(snapshot);
        },
        // 订阅开不起来时把种子作废：宁可交出 unavailable，也不让 Chase 拿一个永不更新的参考价重定价。
        () => {
          live = true;
          seedAbort.abort();
          push(undefined);
        },
      );
      void loadBboSnapshot(coin, seedAbort.signal)
        .then((seed) => {
          if (live || released || seed === undefined) return;
          push(seed);
        })
        // 种子失败不降级订阅：WS 首帧照常接管，UI 停在既有 unavailable 态。
        .catch(() => undefined);
      return () => {
        released = true;
        seedAbort.abort();
        off();
      };
    },
    freshness: (coin) => sub.bboFreshness(coin),
    reduce: (snapshot) => ({ snapshot }),
  });
}

// ---------------------------------------------------------------------------
// trades
// ---------------------------------------------------------------------------

export type PriceChange = "up" | "down" | "flat";
export type RecentTradesStatus = SeededTradesStatus;

/** 滚动缓冲上限（最新在前）。 */
const MAX_TRADES = 50;

export interface TradesState {
  readonly status: RecentTradesStatus;
  /** 最近成交，最新在前，最多 {@link MAX_TRADES} 条。 */
  readonly trades: ReadonlyArray<PerpTrade>;
  /** 最新成交价（写侧派生）；无成交时 undefined。 */
  readonly lastPx: string | undefined;
  /** 最新一笔相对前一笔的方向（写侧派生）；不足以判断时 "flat"。 */
  readonly direction: PriceChange;
}

const INITIAL_TRADES: TradesState = {
  status: "loading",
  trades: [],
  lastPx: undefined,
  direction: "flat",
};

/** trades[0] vs trades[1] 派生方向（与旧 useLastPriceChange 语义一致）。 */
function deriveDirection(trades: ReadonlyArray<PerpTrade>): PriceChange {
  const last = trades[0];
  const prev = trades[1];
  if (last === undefined || prev === undefined) return "flat";
  const cmp = last.price.comparedTo(prev.price);
  return cmp === null || cmp === 0 ? "flat" : cmp > 0 ? "up" : "down";
}

export function createTradesFeed(
  sub: PerpsSubscriptionRepository,
  loadRecentTrades: (coin: string, signal: AbortSignal) => Promise<ReadonlyArray<PerpTrade>>,
  { graceMs }: PublicFeedOptions = {},
): SeededTradesFeed<TradesState> {
  return createSeededTradesFeed<PerpTrade, TradesState>({
    initial: () => INITIAL_TRADES,
    graceMs,
    subscribe: (coin, push, onError) => sub.subscribeTrades(coin, push, onError),
    freshness: (coin) => sub.tradesFreshness(coin),
    load: loadRecentTrades,
    maxItems: MAX_TRADES,
    project: (_previous, status, trades) => ({
      status,
      trades,
      lastPx: trades[0]?.price.toFixed(),
      direction: deriveDirection(trades),
    }),
  });
}

// ---------------------------------------------------------------------------
// activeAssetCtx
// ---------------------------------------------------------------------------

export interface AssetCtxState {
  readonly ctx: AssetCtx | undefined;
  /**
   * `ctx` 是否由当前这条订阅推来。退订后保留的上一份 ctx 为 `false`。
   * 仅表示「本次订阅已收过帧」，不是 transport 按 channel 计时的新鲜度（≠ 账户 feed 的 `freshness`，ADR-0324）。
   */
  readonly fromCurrentSubscription: boolean;
}

/**
 * 通用读口（行情条 / 持仓动作 / 下单票据）读 ctx 的唯一入口：退订后保留的陈 ctx 视为缺值，
 * 等本条订阅首帧——签名路径不拿陈 mark 定价（ADR-0153）。
 */
export function currentSubscriptionCtx(state: AssetCtxState): AssetCtx | undefined {
  return state.fromCurrentSubscription ? state.ctx : undefined;
}

/**
 * teardown 后保留最后一份 ctx、标 `fromCurrentSubscription: false`（ADR-0153）：只有 Portfolio
 * 的 `useMarkPrices` 显式读它，回屏先显示上一份 mark、首帧到了静默替换；其余读口经
 * {@link currentSubscriptionCtx} 过滤，行为同重置。
 */
export function createAssetCtxFeed(
  sub: PerpsSubscriptionRepository,
  { graceMs }: PublicFeedOptions = {},
): CoinFeed<AssetCtxState> {
  return defineCoinFeed<AssetCtx, AssetCtxState>({
    mode: "latest",
    graceMs,
    initial: () => ({ ctx: undefined, fromCurrentSubscription: false }),
    subscribe: (coin, push) => sub.subscribeAssetCtx(coin, push),
    freshness: (coin) => sub.assetCtxFreshness(coin),
    reduce: (ctx) => ({ ctx, fromCurrentSubscription: true }),
    stateAfterClose: (last) => ({ ...last, fromCurrentSubscription: false }),
  });
}

// ---------------------------------------------------------------------------
// allDexsAssetCtxs（全 dex 单订阅，ADR-0152）
// ---------------------------------------------------------------------------

/** 全 dex ctx feed 的唯一 entry key：单 channel，没有 per-coin 维度。 */
export const ALL_ASSET_CTXS_KEY = "all";

export interface AllAssetCtxsState {
  /** 最近一帧；未收到首帧时 undefined。跨帧未变的 ctx / dex / 整帧保持同一引用。 */
  readonly frame: AllDexsAssetCtxsFrame | undefined;
}

/**
 * 常量 key 的 `latest` feed：复用 RAF 合帧与零引用宽限期。
 *
 * - `reduce` 借接收层上一份 state 做跨帧 identity（WS 不经 React Query 结构共享）。
 * - teardown 后保留最后一份快照（ADR-0130 / ADR-0149）：失焦即退订，切回先显示上一份，首帧到了静默替换。
 */
export function createAllAssetCtxsFeed(
  sub: PerpsSubscriptionRepository,
  { graceMs }: PublicFeedOptions = {},
): CoinFeed<AllAssetCtxsState> {
  return defineCoinFeed<AllDexsAssetCtxsFrame, AllAssetCtxsState>({
    mode: "latest",
    graceMs,
    initial: () => ({ frame: undefined }),
    subscribe: (_key, push) => sub.subscribeAllDexsAssetCtxs(push),
    freshness: () => sub.allDexsAssetCtxsFreshness(),
    reduce: (next, prev) => {
      const frame = reuseUnchangedAssetCtxs(prev.frame, next);
      return frame === prev.frame ? prev : { frame };
    },
    stateAfterClose: (last) => last,
  });
}
