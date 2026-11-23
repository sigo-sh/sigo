import { randomUUID } from "expo-crypto";

import { bindOutcomeFavoritesStorage, outcomeFavoriteMarketEntry } from "@sigla/outcome";
import { bindPerpFavoritesStorage, perpFavoriteMarketEntry } from "@sigla/perps";
import type { LocalKeySetStorage } from "@sigla/shared-kernel";
import { bindSpotFavoritesStorage, spotFavoriteMarketEntry } from "@sigla/spot";
import {
  bindFavoriteMarkets,
  bindWatchedTradersStorage,
  watchedTradersFavoriteMarketEntry,
  type FavoriteMarketBinding,
} from "@sigla/users";
import {
  createFavoriteSyncController,
  decodeFavoriteCache,
  encodeFavoriteCache,
  favoriteCacheKey,
  favoriteIdentityOfSession,
} from "@sigla/users/shell";

import { platformRuntime } from "../../boot/platformRuntime";
import { activeAccountStore } from "../auth/activeAccountStore";
import { kvStore } from "../storage/kvStore";
import { mobileUserSession } from "../users/mobileUserSession";
import { isProfileCapabilityAvailable } from "../users/profileCapability";
import { createScopedFavoritesStorage } from "./scopedFavoritesStorage";

export const mobileFavorites = createFavoriteSyncController({
  randomId: randomUUID,
  storage: {
    async read(identity) {
      const value = await kvStore.getItem(favoriteCacheKey(identity));
      return value === null ? null : decodeFavoriteCache(JSON.parse(value));
    },
    write: (identity, cache) =>
      kvStore.setItem(favoriteCacheKey(identity), encodeFavoriteCache(cache)),
    remove: (identity) => kvStore.removeItem(favoriteCacheKey(identity)),
  },
});

const markets = [
  perpFavoriteMarketEntry,
  spotFavoriteMarketEntry,
  outcomeFavoriteMarketEntry,
  watchedTradersFavoriteMarketEntry,
] as const;
const memory: LocalKeySetStorage = {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
};
let binding: FavoriteMarketBinding | null = null;

/** 已恢复的游客集合独立保留；市场组件继续消费原来的三个 store（投影与导入归 `@sigla/users`）。 */
export async function bindMobileFavorites(): Promise<() => void> {
  await Promise.all([
    bindPerpFavoritesStorage(memory),
    bindSpotFavoritesStorage(memory),
    bindOutcomeFavoritesStorage(memory),
    bindWatchedTradersStorage(memory),
  ]);
  // 换成内存存储后的 rehydrate 读到空值，保留已恢复的游客集合；接线以此为游客集合。
  const current = bindFavoriteMarkets({
    controller: mobileFavorites,
    markets,
    guestStorage: createScopedFavoritesStorage(platformRuntime.network.getCurrentNetwork()),
    identity: {
      current: () =>
        isProfileCapabilityAvailable()
          ? favoriteIdentityOfSession(
              mobileUserSession.snapshot(),
              platformRuntime.network.getCurrentNetwork(),
            )
          : null,
      subscribe(listener) {
        const unsubscribe = [
          mobileUserSession.subscribe(listener),
          activeAccountStore.subscribe(listener),
        ];
        return () => {
          for (const stop of unsubscribe) stop();
        };
      },
    },
  });
  binding = current;
  return () => {
    current.dispose();
    if (binding === current) binding = null;
  };
}

/** 明确导入只加选中项，既有云端集合与游客集合都保留。 */
export async function importGuestFavorites(): Promise<void> {
  await binding?.importGuest();
}
