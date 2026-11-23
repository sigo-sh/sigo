import { describe, expect, it } from "vitest";

import { createScopedFavoritesStorage, type WebStringStorage } from "./scopedFavoritesStorage";

function memoryStorage(): WebStringStorage & { readonly values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
}

describe("createScopedFavoritesStorage", () => {
  it("同名 store 在 testnet/mainnet 使用不同 localStorage key", () => {
    const storage = memoryStorage();
    const testnet = createScopedFavoritesStorage("testnet", storage);
    const mainnet = createScopedFavoritesStorage("mainnet", storage);

    testnet.setItem("sigla-perp-favorites-v3", "testnet-value");
    expect(
      createScopedFavoritesStorage("testnet", storage).getItem("sigla-perp-favorites-v3"),
    ).toBe("testnet-value");
    expect(mainnet.getItem("sigla-perp-favorites-v3")).toBeNull();
    mainnet.setItem("sigla-perp-favorites-v3", "mainnet-value");

    expect(storage.values).toEqual(
      new Map([
        ["sigla:favorites:testnet:sigla-perp-favorites-v3", "testnet-value"],
        ["sigla:favorites:mainnet:sigla-perp-favorites-v3", "mainnet-value"],
      ]),
    );
  });

  it("同一网络的 Perp/Spot/Outcome 使用物理分离的 store key", () => {
    const storage = memoryStorage();
    const testnet = createScopedFavoritesStorage("testnet", storage);

    testnet.setItem("sigla-perp-favorites-v3", "perp-value");
    testnet.setItem("sigla-spot-favorites-v3", "spot-value");
    testnet.setItem("sigla-outcome-favorites-v1", "outcome-value");

    expect(storage.values).toEqual(
      new Map([
        ["sigla:favorites:testnet:sigla-perp-favorites-v3", "perp-value"],
        ["sigla:favorites:testnet:sigla-spot-favorites-v3", "spot-value"],
        ["sigla:favorites:testnet:sigla-outcome-favorites-v1", "outcome-value"],
      ]),
    );
  });
});
