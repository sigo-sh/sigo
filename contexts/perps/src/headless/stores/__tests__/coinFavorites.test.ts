// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import { coinFavoritesStore } from "../coinFavorites";

describe("coinFavoritesStore", () => {
  beforeEach(() => {
    localStorage.clear();
    coinFavoritesStore.setState({ keys: [] });
  });

  it("使用稳定 coin key 做本地新增、删除与切换", () => {
    const store = coinFavoritesStore.getState();
    store.add("BTC");
    store.add("BTC");
    store.add("ETH");
    expect(coinFavoritesStore.getState().keys).toEqual(["BTC", "ETH"]);

    coinFavoritesStore.getState().remove("BTC");
    coinFavoritesStore.getState().toggle("ETH");
    coinFavoritesStore.getState().toggle("SOL");

    expect(coinFavoritesStore.getState().keys).toEqual(["SOL"]);
  });
});
