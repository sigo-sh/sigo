import { describe, expect, it } from "vitest";

import { createScopedFavoritesStorage, type MobileStringStorage } from "./scopedFavoritesStorage";

function memoryStorage(): MobileStringStorage & { readonly values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => {
      values.set(key, value);
    },
    removeItem: async (key) => {
      values.delete(key);
    },
  };
}

describe("createScopedFavoritesStorage", () => {
  it("同名 store 在 testnet/mainnet 使用不同 AsyncStorage key", async () => {
    const storage = memoryStorage();
    const testnet = createScopedFavoritesStorage("testnet", storage);
    const mainnet = createScopedFavoritesStorage("mainnet", storage);

    await testnet.setItem("sigla-perp-favorites-v3", "testnet-value");
    await expect(
      createScopedFavoritesStorage("testnet", storage).getItem("sigla-perp-favorites-v3"),
    ).resolves.toBe("testnet-value");
    await expect(mainnet.getItem("sigla-perp-favorites-v3")).resolves.toBeNull();
    await mainnet.setItem("sigla-perp-favorites-v3", "mainnet-value");

    expect(storage.values).toEqual(
      new Map([
        ["sigla:favorites:testnet:sigla-perp-favorites-v3", "testnet-value"],
        ["sigla:favorites:mainnet:sigla-perp-favorites-v3", "mainnet-value"],
      ]),
    );
  });
});
