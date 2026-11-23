// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import { spotFavoritesStore } from "../spotFavorites";

describe("spotFavoritesStore", () => {
  beforeEach(() => {
    localStorage.clear();
    spotFavoritesStore.setState({ keys: [] });
  });

  it("使用稳定 wsCoin key 做本地新增、删除与切换", () => {
    const store = spotFavoritesStore.getState();
    store.add("PURR/USDC");
    store.add("@5");
    store.add("@5");
    store.toggle("PURR/USDC");

    expect(spotFavoritesStore.getState().keys).toEqual(["@5"]);
  });
});
