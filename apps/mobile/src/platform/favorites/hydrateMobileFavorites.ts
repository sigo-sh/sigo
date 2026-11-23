import { bindOutcomeFavoritesStorage, outcomeFavoriteMarketEntry } from "@sigla/outcome";
import { bindPerpFavoritesStorage } from "@sigla/perps";
import { bindSpotFavoritesStorage, spotFavoriteMarketEntry } from "@sigla/spot";
import { bindWatchedTradersStorage, watchedTradersFavoriteMarketEntry } from "@sigla/users";

import { platformRuntime } from "../../boot/platformRuntime";
import { createScopedFavoritesStorage } from "./scopedFavoritesStorage";

/** 按当前运行时 network 从本地存储恢复 Perp / Spot / Outcome / 交易员收藏。 */
export async function hydrateMobileFavorites(): Promise<void> {
  const storage = createScopedFavoritesStorage(platformRuntime.network.getCurrentNetwork());
  const restored = new Map<string, string | null>();
  // Zustand 会吞掉 hydration 错误；先完整读取并校验，失败就让装配点保留重试入口。
  for (const key of [
    "sigla-perp-favorites-v3",
    spotFavoriteMarketEntry.storageKey,
    outcomeFavoriteMarketEntry.storageKey,
    watchedTradersFavoriteMarketEntry.storageKey,
  ]) {
    const value = await storage.getItem(key);
    if (value !== null) {
      const saved: unknown = JSON.parse(value);
      if (
        typeof saved !== "object" ||
        saved === null ||
        !("state" in saved) ||
        typeof saved.state !== "object" ||
        saved.state === null ||
        !("keys" in saved.state) ||
        !Array.isArray(saved.state.keys) ||
        !saved.state.keys.every(
          (item: unknown) => typeof item === "string" && item.length > 0 && item.length <= 128,
        )
      )
        throw new Error("Invalid local favorites");
    }
    restored.set(key, value);
  }
  const hydration = { ...storage, getItem: (key: string) => restored.get(key) ?? null };
  await Promise.all([
    bindPerpFavoritesStorage(hydration),
    bindSpotFavoritesStorage(hydration),
    bindOutcomeFavoritesStorage(hydration),
    bindWatchedTradersStorage(hydration),
  ]);
}
