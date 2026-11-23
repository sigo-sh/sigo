import { describe, expect, it } from "vitest";

import { PerpMarket } from "../entities/PerpMarket";
import { computeMarketLimitPrice } from "./marketOrder";

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

describe("computeMarketLimitPrice", () => {
  it("buy → mid×(1+bps)，规整为合法价", () => {
    // 3000 × 1.01 = 3030（整数，合法）
    expect(computeMarketLimitPrice(market, "buy", "3000", 100)).toBe("3030");
  });

  it("sell → mid×(1-bps)", () => {
    expect(computeMarketLimitPrice(market, "sell", "3000", 100)).toBe("2970");
  });

  it("100% 用户偏好：buy 使用完整滑点，sell 按官方客户端 policy 夹到 70%", () => {
    expect(computeMarketLimitPrice(market, "buy", "3000", 10_000)).toBe("6000");
    expect(computeMarketLimitPrice(market, "sell", "3000", 10_000)).toBe("900");
  });

  // 方向锁（ADR-0134 决策 1）：规整本身不得损害用户。
  // ETH（szDecimals=4）价格网格受 5 sig figs 约束，1801.3×1.01=1819.313 / ×0.99=1783.287
  // 都落在两个合法 tick 之间。
  it("方向锁：保护价不是合法 tick 时，buy 向下取（不比意图贵）", () => {
    expect(computeMarketLimitPrice(market, "buy", "1801.3", 100)).toBe("1819.3");
  });

  it("方向锁：保护价不是合法 tick 时，sell 向上取（不比意图便宜）", () => {
    expect(computeMarketLimitPrice(market, "sell", "1801.3", 100)).toBe("1783.3");
  });

  it("空/NaN mid 守卫（safeBN）→ '0'，不产出 'NaN'", () => {
    // mid="" → safeBN→0 → 0×factor=0 → formatPrice(0)="0"（整数恒合法）。下游 PreSubmitValidator 会拦 0 价。
    expect(computeMarketLimitPrice(market, "buy", "", 100)).toBe("0");
  });
});
