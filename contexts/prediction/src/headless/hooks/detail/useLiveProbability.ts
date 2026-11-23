/**
 * useLiveProbability — 订一个 token（clobTokenId）的实时隐含概率（对照 perps `useOrderBook`）。
 *
 * 挂载 `retain` 接线 WS、卸载幂等 release；经中立 `CoinFeed` 的 per-token store 读值。返回 `BigNumber`
 * 或 `null`（冷启动未到价）——**壳据此回退 REST 快照**。多组件订同一 token 共享一条 socket（transport
 * refcount + CoinFeed 组件级 refcount 双层内化）。
 */
import { useEffect } from "react";
import type BigNumber from "bignumber.js";
import { useStore } from "zustand";

import { usePredictionRuntime } from "../../runtime/predictionRuntimeSlot";

export function useLiveProbability(clobTokenId: string): BigNumber | null {
  const feed = usePredictionRuntime().priceFeed;
  useEffect(() => feed.retain(clobTokenId), [feed, clobTokenId]);
  return useStore(feed.storeFor(clobTokenId), (state) => state.probability);
}
