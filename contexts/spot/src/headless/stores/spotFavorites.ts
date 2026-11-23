/** Spot 收藏的设备本地集合；持久化 key = SpotMarket.wsCoin。 */
import { useStore } from "zustand";

import {
  configureLocalKeySetStorage,
  createLocalKeySetStore,
  type LocalKeySetStorage,
} from "@sigla/shared-kernel";

const STORAGE_KEY = "sigla-spot-favorites-v3";

export const spotFavoritesStore = createLocalKeySetStore(STORAGE_KEY);

export function useSpotFavorites(): readonly string[] {
  return useStore(spotFavoritesStore, (state) => state.keys);
}

export function useToggleSpotFavorite(): (wsCoin: string) => void {
  return useStore(spotFavoritesStore, (state) => state.toggle);
}

/** 装配期：把 spot 收藏 store 接到壳给的持久化存储（hydrate / 切内存存储）。 */
export function bindSpotFavoritesStorage(storage: LocalKeySetStorage): Promise<void> {
  return configureLocalKeySetStorage(spotFavoritesStore, storage);
}

/** 交给 `@sigla/users` 云端收藏接线的 spot 条目（storageKey 即本机持久化 key）。 */
export interface SpotFavoriteMarketEntry {
  readonly marketType: "spot";
  readonly storageKey: typeof STORAGE_KEY;
  readonly store: typeof spotFavoritesStore;
}

/**
 * 装配期：spot 收藏在 `@sigla/users` `bindFavoriteMarkets` 里的条目描述符（市场类型 / 本机持久化 key / store），
 * 壳不再自持 key 常量与 store 引用。是值不是绑定函数，包根门按豁免放行（scripts/arch-root-gate.mjs，SIG-114）。
 */
export const spotFavoriteMarketEntry: SpotFavoriteMarketEntry = {
  marketType: "spot",
  storageKey: STORAGE_KEY,
  store: spotFavoritesStore,
};
