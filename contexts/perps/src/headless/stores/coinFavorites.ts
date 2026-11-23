/** Perp 收藏的设备本地集合；持久化 key = 稳定 coin。 */
import { useStore } from "zustand";

import {
  configureLocalKeySetStorage,
  createLocalKeySetStore,
  type LocalKeySetStorage,
} from "@sigla/shared-kernel";

const STORAGE_KEY = "sigla-perp-favorites-v3";

export const coinFavoritesStore = createLocalKeySetStore(STORAGE_KEY);

export function useCoinFavorites(): readonly string[] {
  return useStore(coinFavoritesStore, (state) => state.keys);
}

export function useToggleCoinFavorite(): (coin: string) => void {
  return useStore(coinFavoritesStore, (state) => state.toggle);
}

/** 装配期：把 perp 收藏 store 接到壳给的持久化存储（hydrate / 切内存存储）。 */
export function bindPerpFavoritesStorage(storage: LocalKeySetStorage): Promise<void> {
  return configureLocalKeySetStorage(coinFavoritesStore, storage);
}

/** 交给 `@sigla/users` 云端收藏接线的 perp 条目（storageKey 即本机持久化 key）。 */
export interface PerpFavoriteMarketEntry {
  readonly marketType: "perps";
  readonly storageKey: typeof STORAGE_KEY;
  readonly store: typeof coinFavoritesStore;
}

/**
 * 装配期：perp 收藏在 `@sigla/users` `bindFavoriteMarkets` 里的条目描述符（市场类型 / 本机持久化 key / store），
 * 壳不再自持 key 常量与 store 引用。是值不是绑定函数，包根门按豁免放行（scripts/arch-root-gate.mjs，SIG-114）。
 */
export const perpFavoriteMarketEntry: PerpFavoriteMarketEntry = {
  marketType: "perps",
  storageKey: STORAGE_KEY,
  store: coinFavoritesStore,
};
