// 「最近看过」的本机存储绑定（SIGLA-2105 / 2111）：web 走 localStorage，并监听 storage 事件让同源多标签页共享一份。
// 状态机（水合 / 去重合并 / 写回）在 `@sigla/unified-search` 的 `createRecentTradersStore`，这里只接后端与订阅。
import { useSyncExternalStore } from "react";

import {
  createRecentTradersStore,
  type RecentTrader,
  type RecentTradersStorage,
} from "@sigla/unified-search";

const STORAGE_KEY = "sigla:recent-traders";

const localStorageBackend: RecentTradersStorage = {
  read() {
    try {
      return window.localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  },
  write(raw) {
    window.localStorage.setItem(STORAGE_KEY, raw);
  },
  remove() {
    window.localStorage.removeItem(STORAGE_KEY);
  },
  watch(onChange) {
    const listener = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) onChange(event.newValue);
    };
    window.addEventListener("storage", listener);
    return () => window.removeEventListener("storage", listener);
  },
};

const store = createRecentTradersStore(localStorageBackend);

export const recordRecentTrader = (entry: RecentTrader): Promise<void> => store.record(entry);

export function useRecentTraders(): readonly RecentTrader[] {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
