/** Outcome 收藏的设备本地集合；持久化 key = OutcomeCard.identityKey。 */
import { useStore } from "zustand";

import {
  configureLocalKeySetStorage,
  createLocalKeySetStore,
  type LocalKeySetStorage,
  type LocalKeySetStore,
} from "@sigla/shared-kernel";

import type { OutcomeIdentityKey } from "../../application/browse/outcomeCard";

const STORAGE_KEY = "sigla-outcome-favorites-v1";

export const outcomeFavoritesStore = createLocalKeySetStore(STORAGE_KEY);

export function useOutcomeFavorites(): readonly string[] {
  return useStore(outcomeFavoritesStore, (state) => state.keys);
}

export function useToggleOutcomeFavorite(): (identityKey: OutcomeIdentityKey) => void {
  return useStore(outcomeFavoritesStore, (state) => state.toggle);
}

/** 壳装配：把收藏集合接到本平台持久化（bootstrap 恢复 / 登录后换内存存储）。 */
export function bindOutcomeFavoritesStorage(storage: LocalKeySetStorage): Promise<void> {
  return configureLocalKeySetStorage(outcomeFavoritesStore, storage);
}

/**
 * 装配期：outcome 收藏在 `@sigla/users` `bindFavoriteMarkets` 里的条目描述符（市场类型 / 本机持久化 key / store），
 * 壳不再自持 key 常量与 store 引用。是值不是绑定函数，包根门按豁免放行（scripts/arch-root-gate.mjs，SIG-114）。
 * key 逐字保持旧值（持久化兼容）。
 */
export const outcomeFavoriteMarketEntry: {
  readonly marketType: "outcome";
  readonly storageKey: string;
  readonly store: LocalKeySetStore;
} = { marketType: "outcome", storageKey: STORAGE_KEY, store: outcomeFavoritesStore };
