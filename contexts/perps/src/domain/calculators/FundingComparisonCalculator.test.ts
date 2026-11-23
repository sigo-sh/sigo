import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  fundingArb,
  fundingArbDirection,
  fundingComparisonOiUsd,
  fundingComparisonTone,
  hourlyFundingRate,
  periodFundingRate,
} from "./FundingComparisonCalculator";

describe("hourlyFundingRate / periodFundingRate", () => {
  it("五档周期换算对齐官方实测（BTC HL，fundingIntervalHours=1）", () => {
    const hourly = hourlyFundingRate("-0.000443", 1);
    expect(periodFundingRate(hourly, "hour").toFixed(6)).toBe("-0.000443");
    expect(periodFundingRate(hourly, "8hour").toFixed(6)).toBe("-0.003544");
    expect(periodFundingRate(hourly, "day").toFixed(6)).toBe("-0.010632");
    expect(periodFundingRate(hourly, "week").toFixed(6)).toBe("-0.074424");
    expect(periodFundingRate(hourly, "year").toFixed(4)).toBe("-3.8807");
  });

  it("fundingIntervalHours=8（Binance 常见周期）先除以 8 再乘展示周期小时数", () => {
    const hourly = hourlyFundingRate("0.0008", 8);
    expect(hourly.toFixed(6)).toBe("0.000100");
    expect(periodFundingRate(hourly, "8hour").toFixed(4)).toBe("0.0008");
    expect(periodFundingRate(hourly, "day").toFixed(4)).toBe("0.0024");
  });

  it("fundingIntervalHours=4（Binance 另一档周期）不得与 8h 的结果混用", () => {
    const hourly = hourlyFundingRate("0.0004", 4);
    expect(hourly.toFixed(6)).toBe("0.000100");
    expect(periodFundingRate(hourly, "8hour").toFixed(4)).toBe("0.0008");
  });
});

describe("fundingArb", () => {
  it("对方费率高于 HL → 正 Arb", () => {
    const arb = fundingArb(new BigNumber("0.001"), new BigNumber("0.0015"));
    expect(arb?.toFixed(4)).toBe("0.0005");
  });

  it("对方费率低于 HL → 负 Arb", () => {
    const arb = fundingArb(new BigNumber("0.001"), new BigNumber("0.0005"));
    expect(arb?.toFixed(4)).toBe("-0.0005");
  });

  it("两边相等 → 0", () => {
    const arb = fundingArb(new BigNumber("0.001"), new BigNumber("0.001"));
    expect(arb?.isZero()).toBe(true);
  });

  it("任一方缺失 → undefined（不得臆造 0）", () => {
    expect(fundingArb(undefined, new BigNumber("0.001"))).toBeUndefined();
    expect(fundingArb(new BigNumber("0.001"), undefined)).toBeUndefined();
  });
});

describe("fundingArbDirection", () => {
  it("三态：正/负/零/缺失", () => {
    expect(fundingArbDirection(new BigNumber("0.0005"))).toBe("longHlShortVenue");
    expect(fundingArbDirection(new BigNumber("-0.0005"))).toBe("longVenueShortHl");
    expect(fundingArbDirection(new BigNumber(0))).toBe("flat");
    expect(fundingArbDirection(undefined)).toBeUndefined();
  });
});

describe("fundingComparisonTone", () => {
  it("负 8h 费率 → negative", () => {
    expect(fundingComparisonTone(hourlyFundingRate("-0.0001", 1))).toBe("negative");
  });

  it("8h 费率恰为 0% → neutral（下边界）", () => {
    expect(fundingComparisonTone(hourlyFundingRate("0", 1))).toBe("neutral");
  });

  it("8h 费率恰为 0.01%（0.0001）→ neutral（上边界，闭区间）", () => {
    // hourly × 8 = 0.0001 ⇒ hourly = 0.0000125
    expect(fundingComparisonTone(hourlyFundingRate("0.0000125", 1))).toBe("neutral");
  });

  it("8h 费率超过 0.01% → positive", () => {
    expect(fundingComparisonTone(hourlyFundingRate("0.0001", 1))).toBe("positive");
  });

  it("三色恒按 8h 口径，不随传入的小时费率对应的『展示周期』变化", () => {
    // 这里只验证入参是「每小时费率」本身，色阶判断内部恒乘 8——不是传参方选的周期。
    const hourly = hourlyFundingRate("0.0000125", 1); // 8h = 0.0001，边界 neutral
    expect(fundingComparisonTone(hourly)).toBe("neutral");
  });

  it("无数据 → undefined", () => {
    expect(fundingComparisonTone(undefined)).toBeUndefined();
  });
});

describe("fundingComparisonOiUsd", () => {
  it("= openInterest × oraclePx（不是 markPx）", () => {
    const oi = fundingComparisonOiUsd("100", "50000");
    expect(oi.toFixed(0)).toBe("5000000");
  });
});
