import { useSyncExternalStore } from "react";

import { mobileFavorites } from "./mobileFavorites";

export function useUserFavorites() {
  return useSyncExternalStore(
    (listener) => mobileFavorites.subscribe(listener),
    () => mobileFavorites.snapshot(),
  );
}
