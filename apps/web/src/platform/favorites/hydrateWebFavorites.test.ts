import { afterEach, describe, expect, it, vi } from "vitest";

import { outcomeFavoritesStore } from "@sigla/outcome/testing";
import { perpFavoriteMarketEntry } from "@sigla/perps";
import { type LocalKeySetStorage } from "@sigla/shared-kernel";
import { spotFavoritesStore } from "@sigla/spot/testing";
import { WATCHED_TRADERS_STORAGE_KEY, watchedTradersStore } from "@sigla/users/testing";

import { platformRuntime } from "@/boot/platformRuntime";

import { hydrateWebFavorites } from "./hydrateWebFavorites";

const TRADER = "0x1111111111111111111111111111111111111111";

const { createScopedStorage, storage } = vi.hoisted(() => {
  // perp / spot / outcome / 交易员收藏走真 store：隔离 storage 里各摆一份已存收藏，断言恢复结果。
  const scopedStorage: LocalKeySetStorage = {
    getItem: (key) =>
      key === "sigla-perp-favorites-v3"
        ? JSON.stringify({ state: { keys: ["BTC"] }, version: 0 })
        : key === "sigla-spot-favorites-v3"
          ? JSON.stringify({ state: { keys: ["@107", "PURR/USDC"] }, version: 0 })
          : key === "sigla-outcome-favorites-v1"
            ? JSON.stringify({ state: { keys: ["question:42"] }, version: 0 })
            : key === "sigla-trader-favorites-v1"
              ? JSON.stringify({
                  state: { keys: ["0x1111111111111111111111111111111111111111"] },
                  version: 0,
                })
              : null,
    setItem: vi.fn(() => undefined),
    removeItem: () => undefined,
  };
  return {
    createScopedStorage: vi.fn(() => scopedStorage),
    storage: scopedStorage,
  };
});

vi.mock("./scopedFavoritesStorage", () => ({
  createScopedFavoritesStorage: createScopedStorage,
}));

const perpFavoritesStore = perpFavoriteMarketEntry.store;
const originalNetwork = platformRuntime.network.getCurrentNetwork();

afterEach(() => {
  platformRuntime.network.switchNetwork(originalNetwork);
  perpFavoritesStore.setState({ keys: [] });
  spotFavoritesStore.setState({ keys: [] });
  outcomeFavoritesStore.setState({ keys: [] });
  watchedTradersStore.setState({ keys: [] });
  vi.clearAllMocks();
});

describe("hydrateWebFavorites", () => {
  it("按运行时网络给 Perp/Spot/Outcome/交易员注入同一份隔离 storage", async () => {
    platformRuntime.network.switchNetwork("mainnet");

    await hydrateWebFavorites();

    expect(createScopedStorage).toHaveBeenCalledWith("mainnet");
    // perp：真 store 从同一份隔离 storage 恢复，且写回同一份 storage。
    expect(perpFavoritesStore.getState().keys).toEqual(["BTC"]);
    perpFavoritesStore.getState().toggle("ETH");
    expect(storage.setItem).toHaveBeenCalledWith("sigla-perp-favorites-v3", expect.any(String));
    expect(spotFavoritesStore.getState().keys).toEqual(["@107", "PURR/USDC"]);
    expect(outcomeFavoritesStore.getState().keys).toEqual(["question:42"]);
    // 交易员收藏：真 store 从同一份隔离 storage 恢复（key 与本机持久化 key 一致）。
    expect(WATCHED_TRADERS_STORAGE_KEY).toBe("sigla-trader-favorites-v1");
    expect(watchedTradersStore.getState().keys).toEqual([TRADER]);
  });
});
