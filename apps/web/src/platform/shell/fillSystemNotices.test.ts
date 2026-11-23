import { describe, expect, it } from "vitest";

import { fillSystemNotices, tradeRouteForCoin } from "./fillSystemNotices";

const fill = (coin: string, isLiquidation = false) => ({ coin, isLiquidation });

describe("fillSystemNotices", () => {
  it("同一市场一帧多笔合并成一条，按市场首次出现排序", () => {
    expect(fillSystemNotices([fill("ETH"), fill("BTC"), fill("ETH")], true)).toEqual([
      { coin: "ETH", kind: "fill" },
      { coin: "BTC", kind: "fill" },
    ]);
  });

  it("市场里有任一笔强平，整条按强平报", () => {
    expect(fillSystemNotices([fill("ETH"), fill("ETH", true), fill("ETH")], true)).toEqual([
      { coin: "ETH", kind: "liquidation" },
    ]);
  });

  it("成交通知关掉：普通成交不报，强平照报", () => {
    expect(fillSystemNotices([fill("ETH"), fill("BTC", true)], false)).toEqual([
      { coin: "BTC", kind: "liquidation" },
    ]);
  });
});

describe("tradeRouteForCoin", () => {
  it("perp / HIP-3 / spot 定位串原样进路径", () => {
    expect(tradeRouteForCoin("ETH")).toBe("/trade/ETH");
    expect(tradeRouteForCoin("xyz:TSLA")).toBe("/trade/xyz:TSLA");
    expect(tradeRouteForCoin("PURR/USDC")).toBe("/trade/PURR/USDC");
    expect(tradeRouteForCoin("@107")).toBe("/trade/@107");
  });

  it("raw outcome coin 的 `#` 转义，不被当成 hash", () => {
    expect(tradeRouteForCoin("#1230")).toBe("/trade/%231230");
  });
});
