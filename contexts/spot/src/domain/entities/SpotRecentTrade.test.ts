import { describe, expect, it } from "vitest";

import { SpotRecentTrade } from "./SpotRecentTrade";

function trade(overrides: Partial<ConstructorParameters<typeof SpotRecentTrade>[0]> = {}) {
  return new SpotRecentTrade({
    coin: "@107",
    price: "1.2345",
    size: "10.5",
    side: "buy",
    hash: "0xabc",
    timestamp: 1_700_000_000_000,
    tid: 42,
    buyer: "0x1111111111111111111111111111111111111111",
    seller: "0x2222222222222222222222222222222222222222",
    ...overrides,
  });
}

describe("SpotRecentTrade", () => {
  it("金融值归一化成 BigNumber", () => {
    const t = trade();
    expect(t.price.toFixed()).toBe("1.2345");
    expect(t.size.toFixed()).toBe("10.5");
  });

  it("保留买方 / 卖方地址", () => {
    const t = trade();
    expect(t.buyer).toBe("0x1111111111111111111111111111111111111111");
    expect(t.seller).toBe("0x2222222222222222222222222222222222222222");
  });

  it("非法金融值守卫到 0，不抛", () => {
    expect(trade({ price: "abc" }).price.toFixed()).toBe("0");
  });

  it("identity = time:coin:tid（HL 官方身份组合）", () => {
    expect(trade().identity).toBe("1700000000000:@107:42");
  });

  it("空 hash 与全零占位 hash 不可追溯", () => {
    expect(trade({ hash: "" }).hasExplorerLink).toBe(false);
    expect(trade({ hash: "0x0000" }).hasExplorerLink).toBe(false);
    expect(trade({ hash: "0xabc" }).hasExplorerLink).toBe(true);
  });
});
