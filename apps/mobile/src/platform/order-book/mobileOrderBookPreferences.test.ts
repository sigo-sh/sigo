import { describe, expect, it } from "vitest";

import {
  createMobileOrderBookPreferences,
  type MobileOrderBookPreferenceStorage,
} from "./mobileOrderBookPreferences";

function memoryStorage(): MobileOrderBookPreferenceStorage & {
  readonly values: Map<string, string>;
} {
  const values = new Map<string, string>();
  return {
    values,
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => {
      values.set(key, value);
    },
  };
}

describe("createMobileOrderBookPreferences", () => {
  it("跨 adapter 实例恢复 descriptor，并保留 network + raw coin 物理分桶", async () => {
    const storage = memoryStorage();
    const first = createMobileOrderBookPreferences(storage);
    const testnetEth = "sigla-hl-book-grouping-v1:testnet:ETH";
    const mainnetEth = "sigla-hl-book-grouping-v1:mainnet:ETH";

    await first.saveGrouping(testnetEth, "sig:5:m:5");

    const restarted = createMobileOrderBookPreferences(storage);
    await expect(restarted.loadGrouping(testnetEth)).resolves.toBe("sig:5:m:5");
    await expect(restarted.loadGrouping(mainnetEth)).resolves.toBeNull();
    expect(storage.values).toEqual(new Map([[testnetEth, "sig:5:m:5"]]));
  });
});
