import { describe, expect, it } from "vitest";

import { createHlBookGroupingPreferenceStore } from "./HlBookGroupingPreferenceStore";

describe("createHlBookGroupingPreferenceStore", () => {
  it("persists descriptor IDs and falls back to session memory when platform storage fails", async () => {
    const values = new Map<string, string>();
    const available = createHlBookGroupingPreferenceStore({
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
    });
    await available.saveGrouping("ETH", "sig:4");
    expect(await available.loadGrouping("ETH")).toBe("sig:4");
    expect(values.get("ETH")).toBe("sig:4");

    const unavailable = createHlBookGroupingPreferenceStore({
      getItem: () => {
        throw new Error("unavailable");
      },
      setItem: () => {
        throw new Error("unavailable");
      },
    });
    await unavailable.saveGrouping("ETH", "sig:3");
    expect(await unavailable.loadGrouping("ETH")).toBe("sig:3");
  });
});
