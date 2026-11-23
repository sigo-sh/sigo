import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  fundingPayment,
  isolatedEntrySkipReason,
  ledgerMarginTiers,
  liquidationPrice,
} from "./margin";

// 资金费与强平价（spec §3，SIGLA-1874）。期望值按 HL 文档的定义手算（权益 = 维持保证金那一点），不经被测公式：
// - 资金费：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/funding
// - 逐仓初始保证金 = 名义 ÷ 杠杆：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/margining
// - 强平价：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/liquidations
// - 分档：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/margin-tiers（BTC：0–150M 40x，>150M 20x）

const bn = (value: BigNumber.Value) => new BigNumber(value);
const SINGLE_40X = ledgerMarginTiers([{ lowerBound: "0", maxLeverage: 40 }]);
const BTC_TIERS = ledgerMarginTiers([
  { lowerBound: "0", maxLeverage: 40 },
  { lowerBound: "150000000", maxLeverage: 20 },
]);

describe("资金费（每小时一次，付款 = 数量 × 价格 × 费率）", () => {
  it("费率为正：多头付、空头收", () => {
    const input = { size: bn("0.5"), price: bn("100000"), rate: bn("0.0000125") };
    // 0.5 × 100000 × 0.0000125 = 0.625
    expect(fundingPayment({ ...input, direction: "long" }).toFixed()).toBe("-0.625");
    expect(fundingPayment({ ...input, direction: "short" }).toFixed()).toBe("0.625");
  });

  it("费率为负：空头付、多头收", () => {
    const input = { size: bn("2"), price: bn("3000"), rate: bn("-0.00002") };
    // 2 × 3000 × 0.00002 = 0.12
    expect(fundingPayment({ ...input, direction: "long" }).toFixed()).toBe("0.12");
    expect(fundingPayment({ ...input, direction: "short" }).toFixed()).toBe("-0.12");
  });
});

describe("强平价（权益 = 维持保证金；维持保证金率 = 最高杠杆下初始保证金的一半）", () => {
  it.each([
    ["long", "5", "8101.2658227848"],
    ["long", "10", "9113.9240506329"],
    ["short", "5", "11851.8518518519"],
    ["short", "10", "10864.1975308642"],
  ] as const)("逐仓 %s、%sx：保证金 = 名义 ÷ 运行杠杆", (direction, leverage, expected) => {
    const entryPrice = bn("10000");
    const size = bn("1");
    const price = liquidationPrice({
      direction,
      size,
      entryPrice,
      isolatedMargin: entryPrice.times(size).div(leverage),
      tiers: SINGLE_40X,
    });
    expect(price?.toFixed(10)).toBe(expected);
  });

  it("单档 40x 多头：1 个 @10000、逐仓保证金 1000 → 1000 + (p − 10000) = p / 80，p = 9000 / 0.9875", () => {
    const price = liquidationPrice({
      direction: "long",
      size: bn(1),
      entryPrice: bn(10000),
      isolatedMargin: bn(1000),
      tiers: SINGLE_40X,
    });
    expect(price?.toFixed(10)).toBe("9113.9240506329");
  });

  it("单档 40x 空头：1000 − (p − 10000) = p / 80，p = 11000 / 1.0125", () => {
    const price = liquidationPrice({
      direction: "short",
      size: bn(1),
      entryPrice: bn(10000),
      isolatedMargin: bn(1000),
      tiers: SINGLE_40X,
    });
    expect(price?.toFixed(10)).toBe("10864.1975308642");
  });

  it("多头保证金比名义价值还厚：跌到 0 也不爆 → null", () => {
    expect(
      liquidationPrice({
        direction: "long",
        size: bn(1),
        entryPrice: bn(10000),
        isolatedMargin: bn(20000),
        tiers: SINGLE_40X,
      }),
    ).toBeNull();
  });

  it("分档：强平价对应的名义价值在第二档（>150M）→ 用 20x 档的维持保证金率与扣减额（1,875,000）", () => {
    // 空头 2000 BTC @100000（名义 2 亿）、逐仓保证金 2000 万：
    // 20M − 2000 (p − 100000) = 2000 p / 40 − 1,875,000 → p = 221,875,000 / 2050
    const price = liquidationPrice({
      direction: "short",
      size: bn(2000),
      entryPrice: bn(100000),
      isolatedMargin: bn(20_000_000),
      tiers: BTC_TIERS,
    });
    expect(price?.toFixed(10)).toBe("108231.7073170732");
    // 若错用第一档（40x）会得到 108641.9753…，名义价值 2.17 亿不在第一档，不是解。
  });

  it("分档：开仓在第二档、跌到强平价时名义价值回到第一档 → 用第一档", () => {
    // 多头 2000 BTC @100000、逐仓保证金 6000 万：第二档试解 70833.33（名义 1.417 亿 < 1.5 亿，不自洽）；
    // 第一档：60M + 2000 (p − 100000) = 2000 p / 80 → p = 140,000,000 / 1975
    const price = liquidationPrice({
      direction: "long",
      size: bn(2000),
      entryPrice: bn(100000),
      isolatedMargin: bn(60_000_000),
      tiers: BTC_TIERS,
    });
    expect(price?.toFixed(10)).toBe("70886.0759493671");
  });

  it("分档：多头留在第二档", () => {
    // 多头 2000 BTC @100000、逐仓保证金 2000 万：20M + 2000 (p − 100000) = 2000 p / 40 − 1,875,000 → p = 178,125,000 / 1950
    const price = liquidationPrice({
      direction: "long",
      size: bn(2000),
      entryPrice: bn(100000),
      isolatedMargin: bn(20_000_000),
      tiers: BTC_TIERS,
    });
    expect(price?.toFixed(10)).toBe("91346.1538461538");
  });
});

describe("逐仓开仓保证金防御闸（正常下单先截到购买力上限）", () => {
  it("可用现金不足名义 ÷ 杠杆时跳过，恰好够时允许", () => {
    expect(isolatedEntrySkipReason(bn("1000"), bn("5"), bn("199.99"))).toBe("insufficient_margin");
    expect(isolatedEntrySkipReason(bn("1000"), bn("5"), bn("200"))).toBeNull();
  });

  it("小数名义全程 BigNumber：0.1 × 2311 ÷ 10 恰好等于 23.11，不误判余额不足", () => {
    expect(isolatedEntrySkipReason(bn("0.1").times("2311"), bn("10"), bn("23.11"))).toBeNull();
    expect(isolatedEntrySkipReason(bn("0.1").times("2311"), bn("10"), bn("23.109999"))).toBe(
      "insufficient_margin",
    );
  });
});
