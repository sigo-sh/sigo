import { describe, expect, it } from "vitest";

import { projectSpotBbo, projectSpotOrderBook, projectSpotSpread } from "./SpotOrderBookProjection";

describe("projectSpotOrderBook", () => {
  it("从最优价累计 base 数量", () => {
    const book = projectSpotOrderBook(
      [
        { px: "100", sz: "2" },
        { px: "99", sz: "3" },
      ],
      [{ px: "101", sz: "1" }],
      10,
    );

    expect(book.bids.map((level) => level.total.toFixed())).toEqual(["2", "5"]);
  });

  it("逐档累计 quote，买侧单档 quote 递减时累计值仍递增", () => {
    const book = projectSpotOrderBook(
      [
        { px: "100", sz: "100" },
        { px: "90", sz: "1" },
      ],
      [],
      10,
    );

    expect(book.bids.map((level) => level.quoteSize.toFixed())).toEqual(["10000", "90"]);
    expect(book.bids.map((level) => level.totalQuote.toFixed())).toEqual(["10000", "10090"]);
  });

  it("maxTotal 取两侧累计 base 的较大值", () => {
    const book = projectSpotOrderBook(
      [{ px: "100", sz: "2" }],
      [
        { px: "101", sz: "1" },
        { px: "102", sz: "4" },
      ],
      10,
    );

    expect(book.maxTotal.toFixed()).toBe("5");
  });
});

describe("projectSpotBbo", () => {
  it("把合法首档价格投影为 BigNumber BBO", () => {
    const result = projectSpotBbo([{ px: "10.25" }], [{ px: "10.26" }]);
    expect(result?.bid.toFixed()).toBe("10.25");
    expect(result?.ask.toFixed()).toBe("10.26");
  });

  it.each([
    { bids: [], asks: [{ px: "1" }] },
    { bids: [{ px: "1" }], asks: [] },
    { bids: [{ px: "NaN" }], asks: [{ px: "1" }] },
    { bids: [{ px: "0" }], asks: [{ px: "1" }] },
    { bids: [{ px: "1" }], asks: [{ px: "-1" }] },
  ])("空档、NaN、零或负价不产出 BBO", ({ bids, asks }) => {
    expect(projectSpotBbo(bids, asks)).toBeUndefined();
  });
});

describe("projectSpotSpread", () => {
  it("以 mid 为分母算 spread 百分比（官方口径，非买一价）", () => {
    // PURR/USDC 真实 BBO：官方同刻显示 0.0457 / 0.993%；买一价分母会得到 0.998%。
    const metrics = projectSpotSpread(projectSpotBbo([{ px: "4.5795" }], [{ px: "4.6252" }]));
    expect(metrics.mid?.toFixed(4)).toBe("4.6024");
    expect(metrics.spread?.toFixed()).toBe("0.0457");
    expect(metrics.spreadPct?.toFixed(3)).toBe("0.993");
    expect(metrics.spreadPct?.toFixed(3)).not.toBe("0.998");
    expect(metrics.spreadBps?.toFixed(1)).toBe("99.3");
  });

  it("BBO 未就绪时两个读数都是 null，调用方不得回退分组档", () => {
    expect(projectSpotSpread(undefined)).toEqual({
      mid: null,
      spread: null,
      spreadPct: null,
      spreadBps: null,
    });
  });

  it.each([
    { bid: "NaN", ask: "1" },
    { bid: "0", ask: "1" },
    { bid: "1", ask: "-1" },
    { bid: "Infinity", ask: "1" },
  ])("非法 BBO（$bid / $ask）不产出价差", ({ bid, ask }) => {
    expect(projectSpotSpread(projectSpotBbo([{ px: bid }], [{ px: ask }]))).toEqual({
      mid: null,
      spread: null,
      spreadPct: null,
      spreadBps: null,
    });
  });
});
