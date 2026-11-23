/**
 * eventFavorites — prediction event 维度的本地收藏 store（Phase-1 个性化，PRD「本地收藏」）。
 *
 * **零身份、纯客户端**：仅设备 storage 持久化，不打 server、不依赖登录（登录与否都能收藏）。
 * 主键 = Gamma event `id`（稳定、URL slug 无关）。storage 由壳注入，headless 不认识平台 global。
 * 账户级跨设备聚合「My Favorites」属 Phase-2，不在此。
 */
import { useStore } from "zustand";
import { combine, persist } from "zustand/middleware";
import { createStore } from "zustand/vanilla";

import {
  createPredictionJSONStorage,
  type PredictionDeviceStorage,
} from "./predictionDeviceStorage";

interface FavoritesState {
  favorites: ReadonlyArray<string>;
}

const INITIAL: FavoritesState = { favorites: [] };

export const eventFavoritesStore = createStore(
  persist(
    combine(INITIAL, (set, get) => ({
      toggle: (eventId: string) => {
        const current = get().favorites;
        if (current.includes(eventId)) {
          set({ favorites: current.filter((id) => id !== eventId) });
        } else {
          set({ favorites: [...current, eventId] });
        }
      },
    })),
    {
      name: "prediction-event-favorites",
      storage: createPredictionJSONStorage<FavoritesState>(),
      partialize: (state) => ({ favorites: state.favorites }),
      skipHydration: true,
    },
  ),
);

export async function configureEventFavoritesStorage(
  storage: PredictionDeviceStorage,
): Promise<void> {
  eventFavoritesStore.persist.setOptions({
    storage: createPredictionJSONStorage<FavoritesState>(storage),
  });
  await eventFavoritesStore.persist.rehydrate();
}

/** 单个 event 的收藏态（订阅 store，收藏集一变即重渲染；卡片星用）。 */
export function useIsEventFavorite(eventId: string): boolean {
  return useStore(eventFavoritesStore, (s) => s.favorites.includes(eventId));
}

/** 标记/取消收藏（订阅 store 取 action；引用稳定，可安全传 onClick）。 */
export function useToggleEventFavorite(): (eventId: string) => void {
  return useStore(eventFavoritesStore, (s) => s.toggle);
}
