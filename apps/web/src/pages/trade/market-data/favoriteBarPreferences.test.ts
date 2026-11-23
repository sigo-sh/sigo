// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import { useFavoriteBarPreferences } from "./favoriteBarPreferences";

const STORAGE_KEY = "sigla.favorite-bar.v1";

describe("收藏栏显示偏好", () => {
  beforeEach(() => {
    useFavoriteBarPreferences.setState({ mode: "change" });
    localStorage.removeItem(STORAGE_KEY);
  });

  it("无存储时默认百分比", async () => {
    await useFavoriteBarPreferences.persist.rehydrate();
    expect(useFavoriteBarPreferences.getState().mode).toBe("change");
  });

  it.each(["price", "change"] as const)("重新加载恢复 %s，且仅保存模式", async (mode) => {
    useFavoriteBarPreferences.getState().setMode(mode);
    const saved = localStorage.getItem(STORAGE_KEY);
    expect(JSON.parse(saved ?? "null")).toEqual({ state: { mode }, version: 0 });
    useFavoriteBarPreferences.setState({ mode: mode === "price" ? "change" : "price" });
    localStorage.setItem(STORAGE_KEY, saved ?? "");
    await useFavoriteBarPreferences.persist.rehydrate();
    expect(useFavoriteBarPreferences.getState().mode).toBe(mode);
  });

  it.each([
    [null, "change"],
    [[], "change"],
    ["price", "change"],
    [42, "change"],
    [{}, "change"],
    [{ mode: "bad" }, "change"],
    [{ mode: null }, "change"],
    [{ mode: "price", setMode: "bad" }, "price"],
  ])("恢复不可信结构 %j 时模式为 %s 且 action 可用", async (state, expected) => {
    useFavoriteBarPreferences.getState().setMode("price");
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ state, version: 0 }));
    await useFavoriteBarPreferences.persist.rehydrate();
    expect(useFavoriteBarPreferences.getState().mode).toBe(expected);
    useFavoriteBarPreferences.getState().setMode("change");
    expect(useFavoriteBarPreferences.getState().mode).toBe("change");
  });
});
