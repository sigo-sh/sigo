import { describe, expect, it } from "vitest";

import { assertDepositAmount, toUsdcUnits } from "./depositAmount";
import { InvalidDepositAmountError } from "./DepositError";

const USDC_DECIMALS = 6;

describe("toUsdcUnits", () => {
  it("1 USDC → 1_000_000 units", () => {
    expect(toUsdcUnits("1", USDC_DECIMALS)).toBe(1_000_000n);
  });

  it("10.5 USDC → 10_500_000 units", () => {
    expect(toUsdcUnits("10.5", USDC_DECIMALS)).toBe(10_500_000n);
  });

  it("大额无精度丢失：1_000_000 USDC → 1e12 units", () => {
    expect(toUsdcUnits("1000000", USDC_DECIMALS)).toBe(1_000_000_000_000n);
  });

  it("超精度尾数按 ROUND_DOWN 截断（不放大）：1.0000005 → 1_000_000", () => {
    expect(toUsdcUnits("1.0000005", USDC_DECIMALS)).toBe(1_000_000n);
  });

  it("亚单位截断：0.123456789 → 123_456", () => {
    expect(toUsdcUnits("0.123456789", USDC_DECIMALS)).toBe(123_456n);
  });

  it("safeBN 守卫：空串 / NaN / null → 0", () => {
    expect(toUsdcUnits("", USDC_DECIMALS)).toBe(0n);
    expect(toUsdcUnits("abc", USDC_DECIMALS)).toBe(0n);
    expect(toUsdcUnits(null, USDC_DECIMALS)).toBe(0n);
  });

  it("number 入参亦可", () => {
    expect(toUsdcUnits(2.5, USDC_DECIMALS)).toBe(2_500_000n);
  });
});

describe("assertDepositAmount", () => {
  it("≥ 最小额通过并返回解析值", () => {
    expect(assertDepositAmount("5", "5").toFixed()).toBe("5");
    expect(assertDepositAmount("10.5", "5").toFixed()).toBe("10.5");
  });

  it("低于最小额 → below-min", () => {
    expect(() => assertDepositAmount("4.99", "5")).toThrow(InvalidDepositAmountError);
    try {
      assertDepositAmount("4.99", "5");
    } catch (e) {
      expect(e).toBeInstanceOf(InvalidDepositAmountError);
      const err = e as InvalidDepositAmountError;
      expect(err.reason).toBe("below-min");
      expect(err.amount).toBe("4.99");
      expect(err.min).toBe("5");
    }
  });

  it("0 / 负数 → below-min", () => {
    expect(() => assertDepositAmount("0", "5")).toThrow(InvalidDepositAmountError);
    expect(() => assertDepositAmount("-5", "5")).toThrow(InvalidDepositAmountError);
  });

  it("无法解析（abc / 空串 / null）→ nan", () => {
    for (const bad of ["abc", "", null]) {
      try {
        assertDepositAmount(bad, "5");
        throw new Error("should have thrown");
      } catch (e) {
        expect(e).toBeInstanceOf(InvalidDepositAmountError);
        expect((e as InvalidDepositAmountError).reason).toBe("nan");
      }
    }
  });
});
