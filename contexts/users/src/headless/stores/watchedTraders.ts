// 收藏交易员（SIGLA-2107，ADR-0251）的订阅读口与装配：键集合 store 与写入口归
// `application/favorites/watchedTraders`（React-free），本文件只放要订阅 store 的 hook 与装配期接线。
import { useStore } from "zustand";

import { configureLocalKeySetStorage, type LocalKeySetStorage } from "@sigla/shared-kernel";

import {
  WATCHED_TRADERS_STORAGE_KEY,
  watchedTraderKey,
  watchedTradersStore,
} from "../../application/favorites/watchedTraders";

/** 已收藏的交易员地址（小写完整 0x），顺序 = 收藏顺序。 */
export function useWatchedTraders(): readonly string[] {
  return useStore(watchedTradersStore, (state) => state.keys);
}

export function useIsWatchedTrader(address: string): boolean {
  const key = watchedTraderKey(address);
  return useStore(watchedTradersStore, (state) =>
    key === null ? false : state.keys.includes(key),
  );
}

/** 装配期：把交易员收藏 store 接到壳给的持久化存储（hydrate / 切内存存储）。 */
export function bindWatchedTradersStorage(storage: LocalKeySetStorage): Promise<void> {
  return configureLocalKeySetStorage(watchedTradersStore, storage);
}

/** 交给云端收藏接线的交易员条目（storageKey 即本机持久化 key）。 */
export interface WatchedTradersFavoriteMarketEntry {
  readonly marketType: "trader";
  readonly storageKey: typeof WATCHED_TRADERS_STORAGE_KEY;
  readonly store: typeof watchedTradersStore;
}

/**
 * 装配期：交易员收藏在 `@sigla/users` `bindFavoriteMarkets` 里的条目描述符（市场类型 / 本机持久化 key / store），
 * 壳不再自持 key 常量与 store 引用。是值不是绑定函数，包根门按豁免放行（scripts/arch-root-gate.mjs，SIG-114）。
 */
export const watchedTradersFavoriteMarketEntry: WatchedTradersFavoriteMarketEntry = {
  marketType: "trader",
  storageKey: WATCHED_TRADERS_STORAGE_KEY,
  store: watchedTradersStore,
};
