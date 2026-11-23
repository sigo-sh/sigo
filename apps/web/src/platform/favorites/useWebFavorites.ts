import { useSyncExternalStore } from "react";

import { webFavorites } from "./webUserFavorites";

export function useWebFavorites() {
  return useSyncExternalStore(
    (listener) => webFavorites.controller.subscribe(listener),
    () => webFavorites.controller.snapshot(),
  );
}
