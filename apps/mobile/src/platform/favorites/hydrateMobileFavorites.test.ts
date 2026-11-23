import { afterEach, describe, expect, it, vi } from "vitest";

import { outcomeFavoritesStore } from "@sigla/outcome/testing";
import { perpFavoriteMarketEntry } from "@sigla/perps";
import { type LocalKeySetStorage } from "@sigla/shared-kernel";
import { spotFavoritesStore } from "@sigla/spot/testing";
import { watchedTradersStore } from "@sigla/users/testing";

import { platformRuntime } from "../../boot/platformRuntime";
import { hydrateMobileFavorites } from "./hydrateMobileFavorites";

const TRADER = "0x1111111111111111111111111111111111111111";

const { createScopedStorage, storage } = vi.hoisted(() => {
  const scopedStorage: LocalKeySetStorage = {
    // perp / spot / outcome / 交易员收藏走真 store：本机已存一份收藏，恢复后应出现在各自 store 里。
    getItem: (key) =>
      key === "sigla-perp-favorites-v3"
        ? JSON.stringify({ state: { keys: ["BTC"] }, version: 0 })
        : key === "sigla-spot-favorites-v3"
          ? JSON.stringify({ state: { keys: ["@107"] }, version: 0 })
          : key === "sigla-outcome-favorites-v1"
            ? JSON.stringify({ state: { keys: ["question:7"] }, version: 0 })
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

describe("hydrateMobileFavorites", () => {
  it("按运行时网络给 Perp/Spot/Outcome 注入同一份隔离 storage", async () => {
    platformRuntime.network.switchNetwork("testnet");

    await hydrateMobileFavorites();

    expect(createScopedStorage).toHaveBeenCalledWith("testnet");
    // perp：真 store 从同一份隔离 storage 恢复，且写回同一份 storage。
    expect(perpFavoritesStore.getState().keys).toEqual(["BTC"]);
    perpFavoritesStore.getState().toggle("ETH");
    expect(storage.setItem).toHaveBeenCalledWith("sigla-perp-favorites-v3", expect.any(String));
    // spot：真 store 从同一份隔离 storage 恢复，且写回同一份 storage。
    expect(spotFavoritesStore.getState().keys).toEqual(["@107"]);
    spotFavoritesStore.getState().toggle("@150");
    expect(storage.setItem).toHaveBeenCalledWith("sigla-spot-favorites-v3", expect.any(String));
    // outcome：同样从隔离 storage 恢复，且写回同一份 storage。
    expect(outcomeFavoritesStore.getState().keys).toEqual(["question:7"]);
    outcomeFavoritesStore.getState().toggle("standalone:9");
    expect(storage.setItem).toHaveBeenCalledWith("sigla-outcome-favorites-v1", expect.any(String));
    // 交易员：同样从隔离 storage 恢复，且写回同一份 storage。
    expect(watchedTradersStore.getState().keys).toEqual([TRADER]);
    watchedTradersStore.getState().toggle("0x2222222222222222222222222222222222222222");
    expect(storage.setItem).toHaveBeenCalledWith("sigla-trader-favorites-v1", expect.any(String));
  });
});
