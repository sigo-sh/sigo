import { describe, expect, it } from "vitest";

import { RecentTrade } from "./RecentTrade";

function makeTrade(hash = "0xabc"): RecentTrade {
  return new RecentTrade({
    coin: "ETH",
    price: "2450.25",
    size: "0.125",
    side: "buy",
    hash,
    timestamp: 1_788_400_000_000,
    tid: 42,
    buyer: "0x1111111111111111111111111111111111111111",
    seller: "0x2222222222222222222222222222222222222222",
  });
}

describe("RecentTrade", () => {
  it("归一化协议金融值并用 time + coin + tid 表达稳定身份", () => {
    const trade = makeTrade();

    expect(trade.price.toFixed()).toBe("2450.25");
    expect(trade.size.toFixed()).toBe("0.125");
    expect(trade.identity).toBe("1788400000000:ETH:42");
    expect(trade.time).toBe(trade.timestamp);
  });

  it("保留买方 / 卖方地址", () => {
    const trade = makeTrade();

    expect(trade.buyer).toBe("0x1111111111111111111111111111111111111111");
    expect(trade.seller).toBe("0x2222222222222222222222222222222222222222");
  });

  it.each(["", "0x0", "0x0000", `0x${"0".repeat(64)}`])("hash=%j 时明确不可链 explorer", (hash) => {
    expect(makeTrade(hash).hasExplorerLink).toBe(false);
  });

  it("非全零 hash 可链 explorer", () => {
    expect(makeTrade("0x0010").hasExplorerLink).toBe(true);
  });
});
