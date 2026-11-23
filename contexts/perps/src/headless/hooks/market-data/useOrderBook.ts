/**
 * useOrderBook — 订阅单 coin 盘口快照（行情层 L2BookFeed 叶子直订，ADR-0015）。
 * 返回默认精度 bids/asks（RawLevel）；仅保留给非盘口 UI 的兼容行情消费者。
 *
 * 切 coin 串台结构性不可能：per-coin store，新 coin 从 `{ snapshot: undefined }`
 * 起步，旧 coin levels 不会漏给新 market（新 szDecimals）格式化（旧 useState
 * 实现需手动重置的场景已被消除）。
 */
import { useEffect } from "react";
import { useStore } from "zustand";

import type { L2BookSnapshot } from "../../../infrastructure/PerpsSubscriptionRepository";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";

export function useOrderBook(coin: string | undefined): L2BookSnapshot | undefined {
  const feed = usePerpsRuntime().l2;
  // retain/release：该 coin 首个订阅者开 WS、末个关停。
  // coin 为 undefined（market 未解析）时不 retain → 不订阅空币，读 "" 的惰性 entry 恒空。
  useEffect(() => (coin === undefined ? undefined : feed.retain(coin)), [feed, coin]);
  return useStore(feed.storeFor(coin ?? ""), (s) => s.snapshot);
}
