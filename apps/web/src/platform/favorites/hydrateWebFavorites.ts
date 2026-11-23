import { bindOutcomeFavoritesStorage } from "@sigla/outcome";
import { bindPerpFavoritesStorage } from "@sigla/perps";
import { bindSpotFavoritesStorage } from "@sigla/spot";
import { bindWatchedTradersStorage } from "@sigla/users";

import { platformRuntime } from "@/boot/platformRuntime";

import { createScopedFavoritesStorage } from "./scopedFavoritesStorage";

/** Web client bootstrap：按 network 从 localStorage 恢复 Perp/Spot/Outcome/交易员收藏。 */
export async function hydrateWebFavorites(): Promise<void> {
  const storage = createScopedFavoritesStorage(platformRuntime.network.getCurrentNetwork());
  await Promise.all([
    bindPerpFavoritesStorage(storage),
    bindSpotFavoritesStorage(storage),
    bindOutcomeFavoritesStorage(storage),
    bindWatchedTradersStorage(storage),
  ]);
}
