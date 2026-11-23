/**
 * spotMarketDataFeeds — spot per-coin 行情层 feed（ADR-0015 ②层）。
 *
 * - assetCtx：快照语义 → `createRafLatest`（一帧多推取最新，中间帧可丢），用 CoinFeed 管理 refcount。
 * - trades：追加流 → `createRafAppend`（一帧 flush 一批不丢条，最新在前，上限 50），同 CoinFeed 管理 refcount。
 *
 * 机制（CoinFeed / rAF 合帧）全部复用 `@sigla/shared-kernel/feeds`，本文件只做 spot channel decode 装配。
 */
import {
  createSeededTradesFeed,
  defineCoinFeed,
  safeBN,
  SnapshotFeed,
  type CoinFeed,
  type SeededTradesFeed,
  type SeededTradesStatus,
} from "@sigla/shared-kernel";

import type { SpotAssetCtx } from "../domain/SpotAssetCtx";
import type { SpotL2BookSnapshot } from "./spotChannels";
import type {
  SpotBboSnapshot,
  SpotSubscriptionRepository,
  SpotTrade,
} from "./SpotSubscriptionRepository";

export type { SpotTrade } from "./SpotSubscriptionRepository";

/** 公共行情 feed 的零引用宽限期（见 `CoinFeedOptions.graceMs`）；由 runtime 装配层注入。 */
export interface PublicFeedOptions {
  readonly graceMs?: number | undefined;
}

// ---------------------------------------------------------------------------
// assetCtx (activeSpotAssetCtx WS channel)
// ---------------------------------------------------------------------------

export interface SpotAssetCtxState {
  readonly ctx: SpotAssetCtx | undefined;
}

export type SpotAssetCtxFeed = CoinFeed<SpotAssetCtxState>;

export function createSpotAssetCtxFeed(
  sub: SpotSubscriptionRepository,
  { graceMs }: PublicFeedOptions = {},
): SpotAssetCtxFeed {
  return defineCoinFeed<SpotAssetCtx, SpotAssetCtxState>({
    mode: "latest",
    graceMs,
    initial: () => ({ ctx: undefined }),
    subscribe: (coin, push) => sub.subscribeActiveSpotAssetCtx(coin, push),
    freshness: (coin) => sub.activeSpotAssetCtxFreshness(coin),
    reduce: (ctx) => ({ ctx }),
  });
}

// ---------------------------------------------------------------------------
// l2Book（不分组的 full-precision 档位；下单票吃档估算用，与盘口视图的 grouping 无关）
// ---------------------------------------------------------------------------

export interface SpotL2BookState {
  readonly snapshot: SpotL2BookSnapshot | undefined;
}

export type SpotL2BookFeed = CoinFeed<SpotL2BookState>;

export function createSpotL2BookFeed(
  sub: SpotSubscriptionRepository,
  { graceMs }: PublicFeedOptions = {},
): SpotL2BookFeed {
  return defineCoinFeed<SpotL2BookSnapshot, SpotL2BookState>({
    mode: "latest",
    graceMs,
    initial: () => ({ snapshot: undefined }),
    subscribe: (coin, push) => sub.subscribeL2Book(coin, push),
    freshness: (coin) => sub.l2BookFreshness(coin),
    reduce: (snapshot) => ({ snapshot }),
  });
}

// ---------------------------------------------------------------------------
// spotAssetCtxs（全市场 ctx 帧，非 per-coin）
// ---------------------------------------------------------------------------

export interface SpotCtxsState {
  /** 键为 wsCoin（如 `"@1035"`），消费方按 `market.wsCoin` 查。 */
  readonly ctxs: ReadonlyMap<string, SpotAssetCtx>;
}

const EMPTY_CTXS: ReadonlyMap<string, SpotAssetCtx> = new Map();

export type SpotCtxsFeed = SnapshotFeed<ReadonlyArray<SpotAssetCtx>, SpotCtxsState>;

/**
 * 全市场 spot ctx 帧（`spotAssetCtxs` channel）——**整帧全量替换**，~15s 一帧（SIGLA-699 实测，
 * FINDINGS `.scratch/SIGLA-699/FINDINGS.md`）。故 latest-wins 合帧正确，中间帧可丢。
 *
 * 🔴 按 `coin` 建 map、**不按数组下标对齐**：实测 12 次相邻比较里有 1 次数组长度不变而 coin
 * 集合变了，按下标对齐会把 A 的价格发给 B。
 *
 * 该 channel 官方文档零覆盖（`llms-full.txt` 全量 grep 0 命中），出处只有社区 SDK——
 * `webData2` 正是「未文档化 → 无公告下线」的先例，形态变化要靠订阅 ack 探针发现。
 */
export function createSpotCtxsFeed(sub: SpotSubscriptionRepository): SpotCtxsFeed {
  return new SnapshotFeed<ReadonlyArray<SpotAssetCtx>, SpotCtxsState>({
    initial: () => ({ ctxs: EMPTY_CTXS }),
    // 🔴 **不擦**（SIGLA-700 翻案）。原先零订阅即擦，理由是「市场列表把空态当『还没到』在用，
    // 回屏的滚动位置恢复以此为前提」——那套恢复机制随 ADR-0130 的卸载门一起退役了，而列表
    // 现在**常驻**：擦掉等于失焦那一刻把一张挂着的列表清空，回屏最多空等一帧（~15s）才重新长出来。
    // 留下的残余是回屏首帧可能印着最多 15s 前的价，下一帧即纠正——比空列表轻得多。
    resetOnRelease: false,
    subscribe: (push) => sub.subscribeSpotAssetCtxs(push),
    freshness: sub.spotAssetCtxsFreshness(),
    reduce: (frame) => {
      const ctxs = new Map<string, SpotAssetCtx>();
      for (const ctx of frame) {
        if (ctx.coin) ctxs.set(ctx.coin, ctx);
      }
      return { ctxs };
    },
  });
}

// ---------------------------------------------------------------------------
// bbo
// ---------------------------------------------------------------------------

export interface SpotBboState {
  readonly snapshot: SpotBboSnapshot | undefined;
}

/** `undefined` = 无可信 BBO（订阅失败）；消费方据此回落 unavailable，不留住陈旧数字。 */
type SpotBboMessage = SpotBboSnapshot | undefined;

export type SpotBboFeed = CoinFeed<SpotBboState>;

/**
 * HL `bbo` channel 只在 BBO 变化时推帧、订阅时不给快照，冷门 pair 可能长时间空着；
 * 故订阅同时拉一次 full-precision l2Book 首档补种子，WS 首帧一到就不再采用种子。
 */
export function createSpotBboFeed(
  sub: SpotSubscriptionRepository,
  loadBboSnapshot: (coin: string, signal: AbortSignal) => Promise<SpotBboSnapshot | undefined>,
  { graceMs }: PublicFeedOptions = {},
): SpotBboFeed {
  return defineCoinFeed<SpotBboMessage, SpotBboState>({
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
        // 订阅开不起来时把种子作废：宁可显示 unavailable，也不留一个永不更新的数字冒充实时价差。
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

/** 滚动缓冲上限（最新在前）。 */
const MAX_TRADES = 50;
export type SpotRecentTradesStatus = SeededTradesStatus;

/** 最新成交相对上一笔的方向；不足两笔或等价时为 "flat"。 */
export type SpotPriceChange = "up" | "down" | "flat";

export interface SpotTradesState {
  readonly status: SpotRecentTradesStatus;
  /** 最近成交，最新在前，最多 {@link MAX_TRADES} 条。 */
  readonly trades: ReadonlyArray<SpotTrade>;
  /** 最新成交价（写侧派生）；无成交时 undefined。 */
  readonly lastPx: string | undefined;
  /** 最新成交方向（写侧派生，口径同 perps TradesFeed）。 */
  readonly direction: SpotPriceChange;
}

const INITIAL_TRADES: SpotTradesState = {
  status: "loading",
  trades: [],
  lastPx: undefined,
  direction: "flat",
};

function deriveDirection(trades: ReadonlyArray<SpotTrade>): SpotPriceChange {
  const last = trades[0];
  const prev = trades[1];
  if (last === undefined || prev === undefined) return "flat";
  const cmp = safeBN(last.px).comparedTo(safeBN(prev.px));
  return cmp === null || cmp === 0 ? "flat" : cmp > 0 ? "up" : "down";
}

/** 与 perps trades feed 同型：`retry` 归 seeded feed，失败档的重拉入口。 */
export type SpotTradesFeed = SeededTradesFeed<SpotTradesState>;

export function createSpotTradesFeed(
  sub: SpotSubscriptionRepository,
  loadRecentTrades: (coin: string, signal: AbortSignal) => Promise<ReadonlyArray<SpotTrade>>,
  { graceMs }: PublicFeedOptions = {},
): SpotTradesFeed {
  return createSeededTradesFeed<SpotTrade, SpotTradesState>({
    initial: () => INITIAL_TRADES,
    graceMs,
    subscribe: (coin, push, onError) => sub.subscribeTrades(coin, push, onError),
    freshness: (coin) => sub.tradesFreshness(coin),
    load: loadRecentTrades,
    maxItems: MAX_TRADES,
    project: (_previous, status, trades) => ({
      status,
      trades,
      lastPx: trades[0]?.px,
      direction: deriveDirection(trades),
    }),
  });
}
