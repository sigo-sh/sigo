import { describe, expect, it } from "vitest";

import { projectSpotRecentTrades } from "./spotRecentTradeMapper";

const wire = [
  { px: "1.23", sz: "10", side: "buy" as const, hash: "0xfeed", time: 1_700_000_000_000, tid: 7 },
  { px: "1.20", sz: "2.5", side: "sell" as const, hash: "0x0", time: 1_700_000_000_001, tid: 8 },
];
const BUYER = "0x1111111111111111111111111111111111111111" as const;
const SELLER = "0x2222222222222222222222222222222222222222" as const;

describe("projectSpotRecentTrades", () => {
  it("按 DTO 顺序产出读模型，coin 取调用方传入的 pair 标识", () => {
    const trades = projectSpotRecentTrades("@107", wire);

    expect(trades.map((t) => t.identity)).toEqual(["1700000000000:@107:7", "1700000000001:@107:8"]);
    expect(trades[0]?.price.toFixed()).toBe("1.23");
    expect(trades[1]?.side).toBe("sell");
  });

  it("占位 hash 的成交不给 Explorer 链接", () => {
    const trades = projectSpotRecentTrades("@107", wire);

    expect(trades[0]?.hasExplorerLink).toBe(true);
    expect(trades[1]?.hasExplorerLink).toBe(false);
  });

  it("空成交流 → 空数组", () => {
    expect(projectSpotRecentTrades("@107", [])).toEqual([]);
  });

  it("users=[buyer, seller] 且合法时保留两侧地址", () => {
    const trades = projectSpotRecentTrades("@107", [{ ...wire[0]!, users: [BUYER, SELLER] }]);

    expect(trades[0]?.buyer).toBe(BUYER);
    expect(trades[0]?.seller).toBe(SELLER);
  });

  it("users 缺失时两侧都为空，成交行本身不丢", () => {
    const trades = projectSpotRecentTrades("@107", wire);

    expect(trades[0]?.buyer).toBeUndefined();
    expect(trades[0]?.seller).toBeUndefined();
    expect(trades[0]?.identity).toBe("1700000000000:@107:7");
  });

  it.each([
    ["长度不足", [BUYER], BUYER, undefined],
    ["长度超出", [BUYER, SELLER, BUYER], BUYER, SELLER],
    ["只有一侧畸形", [BUYER, "0xseller"], BUYER, undefined],
    ["两侧都畸形", ["0xbuyer", "0xseller"], undefined, undefined],
  ] as ReadonlyArray<
    readonly [string, ReadonlyArray<string>, string | undefined, string | undefined]
  >)("%s 时按位校验，不许一侧拖累另一侧", (_label, users, expectedBuyer, expectedSeller) => {
    const trades = projectSpotRecentTrades("@107", [{ ...wire[0]!, users }]);

    expect(trades[0]?.buyer).toBe(expectedBuyer);
    expect(trades[0]?.seller).toBe(expectedSeller);
    expect(trades[0]?.identity).toBe("1700000000000:@107:7");
  });
});
