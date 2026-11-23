// feeds — 实时 feed 的 context-neutral 机制层（ADR-0008 amendment / ADR-0031）。
// 连接传输在 hl-acl；这里是「中立原语」：refcount + rAF 合帧 + zustand store 骨架。
// 各 context 只提供自己的 channel decode，复用这些机制当 thin adapter。
export { CoinFeed, PUBLIC_FEED_GRACE_MS } from "./CoinFeed";
export type { CoinFeedOptions, FeedDisplayDemand } from "./CoinFeed";
export type { FeedView } from "./feedView";

export { MidsFeed } from "./MidsFeed";
export type { AllMids, MidsState, SubscribeAllMids } from "./MidsFeed";

export { SnapshotFeed } from "./SnapshotFeed";
export type { SnapshotFeedSpec } from "./SnapshotFeed";

export { createRafLatest } from "./rafLatest";
export type { RafLatest, RafLatestOptions } from "./rafLatest";

export { createRafAppend } from "./rafAppend";
export {
  createSeededTradesFeed,
  type IdentifiedTrade,
  type SeededTradesFeed,
  type SeededTradesState,
  type SeededTradesStatus,
} from "./createSeededTradesFeed";
export type { RafAppend } from "./rafAppend";

export { defineCoinFeed } from "./defineCoinFeed";
export type { AppendCoinFeedSpec, LatestCoinFeedSpec } from "./defineCoinFeed";

export { ALWAYS_FRESH, combineFreshness, worstFreshness } from "./freshness";
export type { FeedFreshness, FreshnessSource } from "./freshness";

export { defineAccountFeed } from "./defineAccountFeed";
export type {
  AccountFeed,
  AccountFeedBatch,
  AccountFeedFallback,
  AccountFeedSpec,
  AppendAccountFeedSpec,
  AccountFeedStatus,
  FrameSource,
} from "./defineAccountFeed";

export { wireOpenOrdersReconcile } from "./wireOpenOrdersReconcile";
export type {
  OpenOrderLike,
  OpenOrdersSource,
  ReconcilableSession,
} from "./wireOpenOrdersReconcile";
