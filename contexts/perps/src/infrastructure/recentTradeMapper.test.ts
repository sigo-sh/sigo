import { describe, expect, it } from "vitest";

import { mapRecentTrade, type RecentTradeWire } from "./recentTradeMapper";

const BUYER = "0x1111111111111111111111111111111111111111" as const;
const SELLER = "0x2222222222222222222222222222222222222222" as const;

function wire(overrides: Partial<RecentTradeWire> = {}): RecentTradeWire {
  return {
    coin: "ETH",
    side: "B",
    px: "2450.25",
    sz: "0.125",
    hash: "0xabc",
    time: 1_788_400_000_000,
    tid: 42,
    ...overrides,
  };
}

describe("mapRecentTrade users 解码", () => {
  it("users=[buyer, seller] 且合法时保留两侧地址", () => {
    const trade = mapRecentTrade(wire({ users: [BUYER, SELLER] }));

    expect(trade.buyer).toBe(BUYER);
    expect(trade.seller).toBe(SELLER);
  });

  it("users 缺失时两侧都为空，成交行本身不丢", () => {
    const trade = mapRecentTrade(wire());

    expect(trade.buyer).toBeUndefined();
    expect(trade.seller).toBeUndefined();
    expect(trade.identity).toBe("1788400000000:ETH:42");
  });

  it("users 不是数组时两侧都为空，不抛错", () => {
    const trade = mapRecentTrade(
      wire({ users: "0xnot-an-array" as unknown as ReadonlyArray<string> }),
    );

    expect(trade.buyer).toBeUndefined();
    expect(trade.seller).toBeUndefined();
  });

  it.each([
    ["长度不足", [BUYER], BUYER, undefined],
    ["长度超出", [BUYER, SELLER, BUYER], BUYER, SELLER],
    ["只有一侧畸形", [BUYER, "0xseller"], BUYER, undefined],
    ["两侧都畸形", ["0xbuyer", "0xseller"], undefined, undefined],
  ] as ReadonlyArray<
    readonly [string, ReadonlyArray<string>, string | undefined, string | undefined]
  >)("%s 时按位校验，不许一侧拖累另一侧", (_label, users, expectedBuyer, expectedSeller) => {
    const trade = mapRecentTrade(wire({ users }));

    expect(trade.buyer).toBe(expectedBuyer);
    expect(trade.seller).toBe(expectedSeller);
    expect(trade.identity).toBe("1788400000000:ETH:42");
  });
});
