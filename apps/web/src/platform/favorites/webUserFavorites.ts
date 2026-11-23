import { bindOutcomeFavoritesStorage, outcomeFavoriteMarketEntry } from "@sigla/outcome";
import { bindPerpFavoritesStorage, perpFavoriteMarketEntry } from "@sigla/perps";
import type { LocalKeySetStorage } from "@sigla/shared-kernel";
import { bindSpotFavoritesStorage, spotFavoriteMarketEntry } from "@sigla/spot";
import {
  bindWatchedTradersStorage,
  watchedTradersFavoriteMarketEntry,
  type FavoriteMarketBinding,
} from "@sigla/users";

import { platformRuntime } from "@/boot/platformRuntime";

import { isTestnet } from "../shell/env";
import { webUserSession } from "../users/webUserSession";
import { createScopedFavoritesStorage } from "./scopedFavoritesStorage";
import { createWebFavorites } from "./webFavorites";

// 本壳唯一一份用户收藏（SIGLA-1709）。云端收藏与扫码用户身份一样只在 testnet 构建开放（ADR-0205 不开放 mainnet），
// mainnet 构建不接线：各市场 store 照旧直接持久化到本机。

export const webFavorites = createWebFavorites({
  // 用时再取：本模块可能在没有 localStorage 的环境被求值（预渲染），只有真正读写时才碰它。
  storage: {
    getItem: (key) => globalThis.localStorage.getItem(key),
    setItem: (key, value) => globalThis.localStorage.setItem(key, value),
    removeItem: (key) => globalThis.localStorage.removeItem(key),
  },
  session: webUserSession.session,
  network: () => platformRuntime.network.getCurrentNetwork(),
  randomId: () => crypto.randomUUID(),
});

const memory: LocalKeySetStorage = {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
};
let binding: FavoriteMarketBinding | null = null;
const writeFailureListeners = new Set<() => void>();

/** 订阅「用户的一次收藏增删没能存进浏览器」：`WebFavoritesRuntime` 据此在操作处提示（不当作已保存）。 */
export function subscribeFavoriteWriteFailures(listener: () => void): () => void {
  writeFailureListeners.add(listener);
  return () => {
    writeFailureListeners.delete(listener);
  };
}

/** 在 `hydrateWebFavorites` 恢复出游客集合之后调用：store 改用内存存储，游客集合由接线写回本机。 */
export async function bindWebFavorites(): Promise<void> {
  if (!isTestnet || binding !== null) return;
  await Promise.all([
    bindPerpFavoritesStorage(memory),
    bindSpotFavoritesStorage(memory),
    bindOutcomeFavoritesStorage(memory),
    bindWatchedTradersStorage(memory),
  ]);
  binding = webFavorites.bind({
    markets: [
      perpFavoriteMarketEntry,
      spotFavoriteMarketEntry,
      outcomeFavoriteMarketEntry,
      watchedTradersFavoriteMarketEntry,
    ],
    guestStorage: createScopedFavoritesStorage(platformRuntime.network.getCurrentNetwork()),
    onWriteFailed: () => {
      for (const listener of writeFailureListeners) listener();
    },
  });
}

/**
 * 明确导入本机收藏到当前用户（既有云端集合与本机集合都保留）。全部加完回 `true`；没接线 / 没有用户身份 / 途中换了会话
 * 回 `false`。
 */
export async function importGuestFavorites(): Promise<boolean> {
  return (await binding?.importGuest()) ?? false;
}
