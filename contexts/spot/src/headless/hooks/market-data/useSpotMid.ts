/**
 * useSpotMid — 单 coin mid 价格（allMids WS → MidsFeed，ADR-0030）。
 * retain/release 管理 feed 引用计数；多组件同时挂载时共享同一份 WS 订阅。
 */
import { useEffect } from "react";
import { useStore } from "zustand";

import type { SpotMarket } from "../../../domain/entities/SpotMarket";
import { useSpotRuntime } from "../../providers/spotRuntimeSlot";

export function useSpotMid(market: SpotMarket | null): string | null {
  const feed = useSpotRuntime().midsFeed;

  useEffect(() => feed.retain(), [feed]);

  const mids = useStore(feed.store, (s) => s.mids);
  if (!market) return null;
  return mids[market.wsCoin] ?? null;
}
