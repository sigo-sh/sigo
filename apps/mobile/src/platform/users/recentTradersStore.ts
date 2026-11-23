// 「最近看过」的本机存储绑定（SIGLA-2105）：mobile 走 kvStore 单门（ADR-0125）。
// 状态机（水合 / 去重合并 / 写回 / Clear）在 `@sigla/unified-search` 的 `createRecentTradersStore`，这里只接后端与订阅。
import { useSyncExternalStore } from "react";

import {
  createRecentTradersStore,
  type RecentTrader,
  type RecentTradersStorage,
} from "@sigla/unified-search";

import { kvStore } from "../storage/kvStore";

const STORAGE_KEY = "sigla:recent-traders";

const kvStoreBackend: RecentTradersStorage = {
  read: () => kvStore.getItem(STORAGE_KEY),
  write: (raw) => kvStore.setItem(STORAGE_KEY, raw),
  remove: () => kvStore.removeItem(STORAGE_KEY),
};

const store = createRecentTradersStore(kvStoreBackend);

export const recordRecentTrader = (entry: RecentTrader): Promise<void> => store.record(entry);

export const clearRecentTraders = (): Promise<void> => store.clear();

export function useRecentTraders(): readonly RecentTrader[] {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
