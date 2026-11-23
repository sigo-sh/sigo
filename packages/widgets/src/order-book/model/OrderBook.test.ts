import { describe, expect, it } from "vitest";

import { OrderBook } from "./OrderBook";
import type { ProjectedOrderBookLevel } from "./OrderBookDepthProjection";

function lvl(px: string, sz: string, total: string): ProjectedOrderBookLevel {
  // totalQuote 不参与 OrderBook entity 的 spread/depth 派生，置 "0" 占位
  return { px, sz, total, totalQuote: "0" };
}

describe("OrderBook — bestBid / bestAsk", () => {
  it("bestBid = bids[0]，bestAsk = asks[0]", () => {
    const book = new OrderBook({
      bids: [lvl("100", "1", "1"), lvl("99", "2", "3")],
      asks: [lvl("101", "1", "1"), lvl("102", "2", "3")],
    });
    expect(book.bestBid?.px).toBe("100");
    expect(book.bestAsk?.px).toBe("101");
  });

  it("空侧 → undefined", () => {
    const book = new OrderBook({ bids: [], asks: [] });
    expect(book.bestBid).toBeUndefined();
    expect(book.bestAsk).toBeUndefined();
  });
});

describe("OrderBook — distanceFromMid", () => {
  const book = new OrderBook({ bids: [], asks: [] });

  it("ask / bid 档位都返回相对 mid 的无符号百分比", () => {
    expect(book.distanceFromMid("3500", "2500")?.toFixed(4)).toBe("40.0000");
    expect(book.distanceFromMid("1400", "2500")?.toFixed(4)).toBe("44.0000");
  });

  it.each([undefined, null, "invalid", "0", "-1"])("mid=%s → null", (mid) => {
    expect(book.distanceFromMid("2500", mid)).toBeNull();
  });
});

describe("OrderBook — 累计深度 bidDepth / askDepth / maxDepth", () => {
  it("各侧深度 = 末档 total（最外层累计）", () => {
    const book = new OrderBook({
      bids: [lvl("100", "1", "1"), lvl("99", "2", "3")],
      asks: [lvl("101", "1", "1"), lvl("102", "4", "5")],
    });
    expect(book.bidDepth.toFixed()).toBe("3");
    expect(book.askDepth.toFixed()).toBe("5");
  });

  it("maxDepth = max(bidDepth, askDepth)", () => {
    const book = new OrderBook({
      bids: [lvl("100", "1", "3")],
      asks: [lvl("101", "1", "5")],
    });
    expect(book.maxDepth.toFixed()).toBe("5");
  });

  it("空侧深度 = 0", () => {
    const book = new OrderBook({ bids: [], asks: [] });
    expect(book.bidDepth.toFixed()).toBe("0");
    expect(book.askDepth.toFixed()).toBe("0");
    expect(book.maxDepth.toFixed()).toBe("0");
  });
});

describe("OrderBook — depthRatioOf（每档深度占比）", () => {
  const book = new OrderBook({
    bids: [lvl("100", "1", "3")],
    asks: [lvl("101", "1", "5")],
  });

  it("ratio = total / maxDepth × 100", () => {
    expect(book.depthRatioOf("1").toFixed()).toBe("20");
    expect(book.depthRatioOf("3").toFixed()).toBe("60");
  });

  it("total ≥ maxDepth → 封顶 100", () => {
    expect(book.depthRatioOf("5").toFixed()).toBe("100");
    expect(book.depthRatioOf("8").toFixed()).toBe("100");
  });

  it("maxDepth = 0 → 0（不除零）", () => {
    const empty = new OrderBook({ bids: [], asks: [] });
    expect(empty.depthRatioOf("1").toFixed()).toBe("0");
  });
});
