/**
 * useOutcomeMid — 单 coin mid 价格（allMids WS → 共享 MidsFeed，同 useSpotMid）。
 * retain/release 管理 feed 引用计数；多组件同时挂载时共享同一份 WS 订阅。
 * coin 须为 outcome raw coin（如 "#70030"）；Yes/No 各有独立 allMids key。
 */
import { useEffect } from "react";
import { useStore } from "zustand";

import { useOutcomeRuntime } from "../providers/outcomeRuntimeSlot";

export function useOutcomeMid(coin: string | null): string | null {
  const feed = useOutcomeRuntime().midsFeed;

  useEffect(() => feed.retain(), [feed]);

  const mids = useStore(feed.store, (s) => s.mids);
  if (!coin) return null;
  return mids[coin] ?? null;
}
