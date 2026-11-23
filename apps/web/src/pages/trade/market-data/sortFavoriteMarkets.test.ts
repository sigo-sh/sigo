import { describe, expect, it } from "vitest";

import { sortFavoriteMarkets } from "./sortFavoriteMarkets";

function perp(key: string, displayName = `${key}-USDC`) {
  return { kind: "perp", key, identity: { displayName, locator: key } };
}

describe("收藏显示名排序", () => {
  it("同显示名用完整 kind:key 决定顺序，保留 dex 身份与原数组", () => {
    const items = [
      perp("xyz:BTC", "BTC-USDC"),
      perp("ETH"),
      perp("abc:BTC", "BTC-USDC"),
      perp("BTC"),
    ];
    const sorted = sortFavoriteMarkets(items);
    expect(sorted.map((item) => item.key)).toEqual(["abc:BTC", "BTC", "xyz:BTC", "ETH"]);
    expect(items.map((item) => item.key)).toEqual(["xyz:BTC", "ETH", "abc:BTC", "BTC"]);
    expect(sorted[0]).toBe(items[2]);
  });

  it("显示名相同时先按 kind 区分，并保留每个原始项目", () => {
    const spot = { kind: "spot", key: "@1", identity: { displayName: "BTC-USDC", locator: "@1" } };
    const item = perp("xyz:BTC", "BTC-USDC");
    expect(sortFavoriteMarkets([spot, item])).toEqual([item, spot]);
  });

  it("数字名沿 plain localeCompare 顺序，不启用 numeric 选项", () => {
    expect(sortFavoriteMarkets([perp("A2"), perp("A10")]).map((item) => item.key)).toEqual([
      "A10",
      "A2",
    ]);
    expect(sortFavoriteMarkets([])).toEqual([]);
  });
});

it("Outcome name 与完整 Perp/Spot displayName 混排，同名保 kind:key tie", () => {
  const outcome = {
    kind: "outcome",
    key: "question:42",
    identity: { displayName: "BTC-USDC", locator: "btc-usdc-yes" },
  };
  const spot = { kind: "spot", key: "@1", identity: { displayName: "BTC-USDC", locator: "@1" } };
  const before = [spot, perp("ETH"), outcome, perp("BTC")];
  expect(sortFavoriteMarkets(before).map((item) => `${item.kind}:${item.key}`)).toEqual([
    "outcome:question:42",
    "perp:BTC",
    "spot:@1",
    "perp:ETH",
  ]);
  expect(before[0]).toBe(spot);
});

it("未解析的身份按定位串排序", () => {
  const unresolved = { kind: "spot", key: "@9", identity: { displayName: null, locator: "@9" } };
  expect(sortFavoriteMarkets([perp("BTC"), unresolved]).map((item) => item.key)).toEqual([
    "@9",
    "BTC",
  ]);
});
