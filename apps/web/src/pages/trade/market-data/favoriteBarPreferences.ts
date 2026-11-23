import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { FavoriteMetricMode } from "./FavoriteMarketItem";

interface FavoriteBarPreferences {
  readonly mode: FavoriteMetricMode;
  readonly setMode: (mode: FavoriteMetricMode) => void;
}

export const useFavoriteBarPreferences = create<FavoriteBarPreferences>()(
  persist((set) => ({ mode: "change", setMode: (mode) => set({ mode }) }), {
    name: "sigla.favorite-bar.v1",
    storage: typeof window === "undefined" ? undefined : createJSONStorage(() => localStorage),
    partialize: (state) => ({ mode: state.mode }),
    // 持久化值是不可信输入；只恢复合法标量，保留当前 action。
    merge: (persisted: unknown, current) => ({
      ...current,
      mode:
        typeof persisted === "object" &&
        persisted !== null &&
        !Array.isArray(persisted) &&
        "mode" in persisted &&
        (persisted.mode === "price" || persisted.mode === "change")
          ? persisted.mode
          : "change",
    }),
  }),
);
