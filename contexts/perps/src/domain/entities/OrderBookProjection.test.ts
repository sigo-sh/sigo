import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { projectPerpsBbo, projectPerpsSpread } from "./OrderBookProjection";

const bids = [
  { px: "100", sz: "2" },
  { px: "99", sz: "3" },
  { px: "98", sz: "5" },
];
const asks = [
  { px: "101", sz: "1" },
  { px: "102", sz: "4" },
];

describe("projectPerpsBbo（最优买卖价投影）", () => {
  it("直接把双侧首档投影成 BigNumber", () => {
    const bbo = projectPerpsBbo(bids, asks);
    expect(bbo.bid?.toFixed()).toBe("100");
    expect(bbo.ask?.toFixed()).toBe("101");
  });

  it("空盘口与单边盘口独立保留空侧", () => {
    expect(projectPerpsBbo([], [])).toEqual({ bid: undefined, ask: undefined });
    const bidOnly = projectPerpsBbo(bids, []);
    expect(bidOnly.bid?.toFixed()).toBe("100");
    expect(bidOnly.ask).toBeUndefined();
  });

  it("非法价格为空，不返回 NaN 或猜测为 0", () => {
    const bbo = projectPerpsBbo([{ px: "abc", sz: "1" }], [{ px: "Infinity", sz: "1" }]);
    expect(bbo).toEqual({ bid: undefined, ask: undefined });
  });
});

describe("projectPerpsSpread（真实 BBO 价差投影）", () => {
  it("绝对价差取 ask-bid，百分比以 BBO mid 为分母", () => {
    const spread = projectPerpsSpread({
      bid: new BigNumber("4.5795"),
      ask: new BigNumber("4.6252"),
    });

    expect(spread.mid?.toFixed(4)).toBe("4.6024");
    expect(spread.spread?.toFixed(4)).toBe("0.0457");
    expect(spread.spreadPct?.toFixed(3)).toBe("0.993");
    expect(spread.spreadBps?.toFixed(1)).toBe("99.3");
  });

  it("缺侧或非法 mid → null，不回退到分组盘口", () => {
    const unavailable = { mid: null, spread: null, spreadPct: null, spreadBps: null };
    expect(projectPerpsSpread(undefined)).toEqual(unavailable);
    expect(projectPerpsSpread({ bid: new BigNumber("100"), ask: undefined })).toEqual(unavailable);
    expect(projectPerpsSpread({ bid: new BigNumber("-1"), ask: new BigNumber("1") })).toEqual(
      unavailable,
    );
  });
});

it("同一权威 BBO 的价差成品被所有消费者复用", () => {
  const bbo = projectPerpsBbo([{ px: "100", sz: "1" }], [{ px: "101", sz: "1" }]);
  expect(projectPerpsSpread(bbo)).toBe(projectPerpsSpread(bbo));
});
