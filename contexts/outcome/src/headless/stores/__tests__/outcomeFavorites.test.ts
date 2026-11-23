import { beforeEach, describe, expect, it } from "vitest";

import type { LocalKeySetStorage } from "@sigla/shared-kernel";

import { bindOutcomeFavoritesStorage, outcomeFavoritesStore } from "../outcomeFavorites";

function memoryStorage(
  initial: Readonly<Record<string, string>> = {},
): LocalKeySetStorage & { readonly values: Map<string, string> } {
  const values = new Map(Object.entries(initial));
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

describe("outcomeFavoritesStore", () => {
  beforeEach(async () => {
    outcomeFavoritesStore.setState({ keys: [] });
    await bindOutcomeFavoritesStorage(memoryStorage());
  });

  it("toggle 对同一个 identity 执行收藏与取消", () => {
    outcomeFavoritesStore.getState().toggle("question:42");
    expect(outcomeFavoritesStore.getState().keys).toEqual(["question:42"]);

    outcomeFavoritesStore.getState().toggle("question:42");
    expect(outcomeFavoritesStore.getState().keys).toEqual([]);
  });

  it("从独立 Outcome namespace hydration 持久化 identity key set", async () => {
    const storage = memoryStorage({
      "sigla-outcome-favorites-v1": JSON.stringify({
        state: { keys: ["standalone:9"] },
        version: 0,
      }),
    });

    await bindOutcomeFavoritesStorage(storage);

    expect(outcomeFavoritesStore.getState().keys).toEqual(["standalone:9"]);
    outcomeFavoritesStore.getState().toggle("question:7");
    expect(storage.values.has("sigla-outcome-favorites-v1")).toBe(true);
  });
});
