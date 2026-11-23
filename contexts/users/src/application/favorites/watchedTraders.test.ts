import { beforeEach, describe, expect, it } from "vitest";

import { toggleWatchedTrader, watchedTradersStore } from "./watchedTraders";

const ADDRESS = "0x5117c0a3b4e9d2f1a7c6b5e4d3c2b1a09f8eec09";

beforeEach(() => {
  watchedTradersStore.setState({ keys: [] });
});

describe("收藏交易员的本机键集合", () => {
  it("地址归一为小写完整 0x；再点一次取消", () => {
    toggleWatchedTrader(ADDRESS.toUpperCase());
    expect(watchedTradersStore.getState().keys).toEqual([ADDRESS]);

    toggleWatchedTrader(ADDRESS);
    expect(watchedTradersStore.getState().keys).toEqual([]);
    toggleWatchedTrader(ADDRESS);
    expect(watchedTradersStore.getState().keys).toEqual([ADDRESS]);
  });

  it("地址片段 / 非地址不写进收藏", () => {
    for (const value of ["0x9893", "BTC", "", "   "]) toggleWatchedTrader(value);
    expect(watchedTradersStore.getState().keys).toEqual([]);
  });
});
