import { describe, expect, it } from "vitest";

import { projectOrderBook } from "./OrderBookProjection";

const bids = [
  { px: "100", sz: "2" },
  { px: "99", sz: "3" },
  { px: "98", sz: "5" },
];
const asks = [
  { px: "101", sz: "1" },
  { px: "102", sz: "4" },
];

describe("projectOrderBook（盘口累计深度投影）", () => {
  it("从最优价累计 size：每档 total = 自身 + 前序之和", () => {
    const book = projectOrderBook(bids, asks, 10);
    expect(book.bids.map((l) => l.total.toString())).toEqual(["2", "5", "10"]);
    expect(book.asks.map((l) => l.total.toString())).toEqual(["1", "5"]);
  });

  it("maxTotal = 两侧累计末档的较大者", () => {
    const book = projectOrderBook(bids, asks, 10);
    // bids 末档累计 10 > asks 末档累计 5
    expect(book.maxTotal.toString()).toBe("10");
  });

  it("depth 截断：只取 top N 档，累计也只到第 N 档", () => {
    const book = projectOrderBook(bids, asks, 2);
    expect(book.bids).toHaveLength(2);
    expect(book.bids.map((l) => l.total.toString())).toEqual(["2", "5"]);
    expect(book.maxTotal.toString()).toBe("5"); // bids 截到累计 5，asks 累计 5
  });

  it("原始 px/sz 串原样保留（格式化留 UI）", () => {
    const book = projectOrderBook(bids, asks, 10);
    expect(book.bids[0]).toMatchObject({ px: "100", sz: "2" });
  });

  it("空盘口：两侧空数组 → maxTotal=0、不抛", () => {
    const book = projectOrderBook([], [], 10);
    expect(book.bids).toHaveLength(0);
    expect(book.asks).toHaveLength(0);
    expect(book.maxTotal.toString()).toBe("0");
  });

  it("非法 price/size 不进入可点击投影，也不占用 depth", () => {
    const book = projectOrderBook(
      [
        { px: "100", sz: "abc" },
        { px: "Infinity", sz: "1" },
        { px: "0", sz: "1" },
        { px: "99.5", sz: "-1" },
        { px: "99", sz: "2" },
        { px: "98", sz: "3" },
      ],
      [],
      2,
    );
    expect(book.bids.map((l) => l.px)).toEqual(["99", "98"]);
    expect(book.bids.map((l) => l.total.toString())).toEqual(["2", "5"]);
  });

  it("逐档累计 quote 并以累计 quote / cumulative base 投影 VWAP", () => {
    const book = projectOrderBook(
      [
        { px: "100", sz: "1" },
        { px: "98", sz: "3" },
      ],
      [],
      10,
    );
    const secondLevel = book.bids[1];
    expect(secondLevel?.quoteSize.toFixed()).toBe("294");
    expect(secondLevel?.total.toFixed()).toBe("4");
    expect(secondLevel?.totalQuote.toFixed()).toBe("394");
    expect(secondLevel?.averagePrice?.toFixed(1)).toBe("98.5");
    expect(secondLevel?.averagePrice?.toFixed()).not.toBe("98");
  });

  it("浮点漂移回归：0.1 × 2311 精确得到 231.10", () => {
    const book = projectOrderBook([{ px: "2311", sz: "0.1" }], [], 1);
    const level = book.bids[0];
    if (level === undefined) throw new Error("fixture level missing");

    expect(level.quoteSize.toFixed(2)).toBe("231.10");
    expect(level.quoteSize.toFixed(2)).not.toBe("231.11");
    expect(level.totalQuote.toFixed(2)).toBe("231.10");
  });

  it("档位详情从权威 mid 投影距离，mid 缺失或非法时保留空值", () => {
    const book = projectOrderBook([{ px: "98", sz: "4" }], [], 1);
    const level = book.bids[0];
    if (level === undefined) throw new Error("fixture level missing");

    const ready = book.detailsFor(level, "100");
    expect(ready.distanceFromMid?.toFixed(4)).toBe("2.0000");
    expect(ready.averagePrice?.toFixed()).toBe("98");
    expect(ready.cumulativeBase.toFixed()).toBe("4");
    expect(ready.cumulativeQuote.toFixed()).toBe("392");
    expect(book.detailsFor(level, undefined).distanceFromMid).toBeNull();
    expect(book.detailsFor(level, "Infinity").distanceFromMid).toBeNull();
    expect(book.detailsFor(level, "0").distanceFromMid).toBeNull();
  });

  it("非法输入不会被格式化成可点击 0 档", () => {
    const book = projectOrderBook([{ px: "bad", sz: "bad" }], [], 1);
    expect(book.bids).toEqual([]);
  });

  it("最优价 + 价差：bestBid=首买 / bestAsk=首卖 / spread=差", () => {
    const book = projectOrderBook(bids, asks, 10);
    expect(book.bestBid?.toString()).toBe("100");
    expect(book.bestAsk?.toString()).toBe("101");
    expect(book.spread?.toString()).toBe("1");
  });

  it("买卖比：bidDepth /（bidDepth + askDepth），投影档内累计", () => {
    const book = projectOrderBook(bids, asks, 10);
    // bidDepth=10、askDepth=5 → bidRatio = 10/15
    expect(book.bidDepth.toString()).toBe("10");
    expect(book.askDepth.toString()).toBe("5");
    expect(book.bidRatio.toFixed(4)).toBe("0.6667");
  });

  it("空盘口：bestBid/bestAsk/spread=null、bidRatio=0.5 中性", () => {
    const book = projectOrderBook([], [], 10);
    expect(book.bestBid).toBeNull();
    expect(book.bestAsk).toBeNull();
    expect(book.spread).toBeNull();
    expect(book.bidRatio.toString()).toBe("0.5");
  });

  it("单侧空：spread=null（不臆造 0）", () => {
    const book = projectOrderBook(bids, [], 10);
    expect(book.bestBid?.toString()).toBe("100");
    expect(book.bestAsk).toBeNull();
    expect(book.spread).toBeNull();
  });
});

it("同一组可见档位与深度复用成品投影，深度变化重新投影", () => {
  const bids = [{ px: "100", sz: "2" }];
  const asks = [{ px: "101", sz: "3" }];
  const first = projectOrderBook(bids, asks, 10);
  expect(projectOrderBook(bids, asks, 10)).toBe(first);
  expect(projectOrderBook(bids, asks, 1)).not.toBe(first);
});
