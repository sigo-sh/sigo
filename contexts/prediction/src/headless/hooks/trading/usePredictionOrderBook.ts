/**
 * usePredictionOrderBook — 订一个 `OutcomeToken`（clobTokenId）的实时盘口（对照 `useLiveProbability` / perps `useOrderBook`）。
 *
 * 挂载 retain 接线（REST 首帧播种 + WS 增量），卸载幂等 release。**per-token store ⇒ 切侧/切行不串台**
 * 结构性成立：新 token = 新 store 从空 ladder 起步，旧侧数据不可能闪现（这正是 perps 那个「切 coin 崩溃」
 * bug 的结构性根治法）。
 *
 * 派生（累计 notional / 深度条占比 / 价差）全部经 domain `projectOrderBook` —— **壳只做格式化，不裸算**。
 */
import { useEffect } from "react";
import BigNumber from "bignumber.js";
import { useStore } from "zustand";

import {
  newerTrade,
  projectOrderBook,
  selectedSideLastTrade,
  type PredictionOrderBookView,
} from "../../../domain/entities/PredictionOrderBook";
import type { BookStatus } from "../../runtime/predictionRuntime";
import { usePredictionRuntime } from "../../runtime/predictionRuntimeSlot";
import { useMarketTradeSeed } from "../detail/useMarketTradeSeed";

export interface UsePredictionOrderBookInput {
  /** 要看哪一侧的 book。**per-token 非 per-market**：Yes / No 各有各的一本。 */
  readonly tokenId: string;
  /**
   * 对侧 token。**Last 必须同时看两侧的成交帧**——成交可能恒记在某一侧（实测 Spain 60s：Yes 3 条 /
   * No 0 条），只认本侧的话 NO tab 会长期空着。取两侧较新 ⇒ 不依赖「NO 是否独立发成交帧」这个未验问题。
   */
  readonly siblingTokenId: string;
  /**
   * 该 market 的 `conditionId`，用于给 `Last` 做冷启动播种（见 `useMarketTradeSeed`）。
   *
   * 省略 / `null` = 不播种，退回纯 WS 行为（冷启动显 `—`）。**必须是 conditionId 不是 tokenId**：
   * Data API `/trades` 没有 token 级过滤，传错键会静默返回全站成交流。
   */
  readonly conditionId?: string | null;
}

export interface PredictionOrderBookResult {
  /** 可视投影（已切档；累计额/占比/价差皆 domain 派生）。 */
  readonly view: PredictionOrderBookView;
  /** 本 market 的 tick（`/book` 顺带白拿）；null = 未到/缺省，**壳绝不回退硬编码**。 */
  readonly tickSize: BigNumber | null;
  /** 空盘口 ≠ 加载中 ≠ 取数失败 ≠ 已终结——四态可辨。 */
  readonly status: BookStatus;
  /** 重试 REST 首帧（`error` 态的出路；非 error 态调用是 no-op）。 */
  readonly retry: () => void;
  /**
   * 最近成交价，**以所选侧计价**（对侧的那笔已换算成补数）。null = 无 WS 帧且无种子 → 壳显 `—`。
   *
   * 两个来源：WS 成交帧（实时，毫秒精度）+ Data API `/trades` 的冷启动种子（秒精度，同刻让 WS 赢）。
   * ⚠️ **始终不认 `/book.last_trade_price`**：它两侧恒同值、方向不可知（findings/04）。
   */
  readonly lastTradePrice: BigNumber | null;
}

/** 每侧可视档数。够填满滚动区且留出可滚余量；再深的档没人读，白撑 DOM。 */
const BOOK_DEPTH = 20;

export function usePredictionOrderBook({
  tokenId,
  siblingTokenId,
  conditionId = null,
}: UsePredictionOrderBookInput): PredictionOrderBookResult {
  const { bookFeed, tradeFeed } = usePredictionRuntime();

  useEffect(() => bookFeed.retain(tokenId), [bookFeed, tokenId]);

  /**
   * 两侧的成交都要订（Last 取较新的那笔），且**按【排序后的 token 对】retain，不按所选侧**。
   *
   * ⚠️ 若分两个 effect 各订 `tokenId` / `siblingTokenId`：切侧时两者对调 ⇒ 两个 effect 的 dep 都变 ⇒
   * React 先跑完全部 cleanup 再跑 effect ⇒ 两个 token 的 refcount 都**瞬时归零** ⇒ CoinFeed 的
   * reset-on-idle 把两侧的成交记忆一起清空 ⇒ 切侧后 Last 变 `—`（该显补数）。集成测抓到过。
   *
   * 排序消掉「谁是所选侧」这一维 ⇒ 切侧前后 `tokenA`/`tokenB` 逐个恒等 ⇒ effect 根本不重跑，
   * 订阅不 churn、记忆不丢。这也正是语义：面板开着期间**两侧的成交流都要一直在**，与看哪一侧无关。
   */
  const [tokenA, tokenB] =
    tokenId < siblingTokenId
      ? ([tokenId, siblingTokenId] as const)
      : ([siblingTokenId, tokenId] as const);
  useEffect(() => {
    const releases = [tokenA, tokenB].map((token) => tradeFeed.retain(token));
    return () => releases.forEach((release) => release());
  }, [tradeFeed, tokenA, tokenB]);

  const state = useStore(bookFeed.storeFor(tokenId));
  const ownTrade = useStore(tradeFeed.storeFor(tokenId), (s) => s.lastTrade);
  const siblingTrade = useStore(tradeFeed.storeFor(siblingTokenId), (s) => s.lastTrade);

  /**
   * 冷启动种子，**只在盘口确认活着（`ready`）后才发**。
   *
   * 判据取 `ready` 而非「非 `ended`」：`loading` 期间我们还不知道这本账在不在，此时就发等于
   * 对每个已结算 market 都白打一发——而实测已结算 market 的 `/trades` 仍返 **200 + 完整历史**
   * （与 `/book` 的 404 不同调），那份陈旧数据会被缓存下来，在「该盘已结束」的面板上冒充实时成交价。
   * 等 `/book` 先表态再播种，代价只是晚一个 render，换来的是「死盘零请求、零陈旧数据」。
   */
  const bookIsLive = state.status === "ready";
  const seeds = useMarketTradeSeed(conditionId, bookIsLive);

  // `/trades` 服务端按时刻降序 ⇒ 每一侧的首个命中即该侧最近的那一笔。
  // 盘口不活着时一律不认种子（缓存可能残留上一轮的数据）。
  const ownSeed = bookIsLive ? (seeds.find((t) => t.assetId === tokenId) ?? null) : null;
  const siblingSeed = bookIsLive ? (seeds.find((t) => t.assetId === siblingTokenId) ?? null) : null;
  return {
    view: projectOrderBook(state.ladder, BOOK_DEPTH),
    tickSize: state.tickSize === null ? null : new BigNumber(state.tickSize),
    status: state.status,
    retry: state.retry,
    // 派生归 domain：每侧先取「WS 帧 vs 种子」较新的（同刻让 WS 赢——种子只有秒级精度），
    // 再取两侧较新 + 对侧补数。壳只格式化。
    lastTradePrice: selectedSideLastTrade(
      newerTrade({ wsFrame: ownTrade, seed: ownSeed }),
      newerTrade({ wsFrame: siblingTrade, seed: siblingSeed }),
    ),
  };
}
