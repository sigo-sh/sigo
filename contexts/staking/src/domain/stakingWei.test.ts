import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { quantizeStakingMaximum, stakingWei, validateStakingAmount } from "./stakingWei";

describe("stakingWei", () => {
  it("十进制 HYPE 精确换成 1e8 整数", () => {
    expect(stakingWei("1")).toBe(100_000_000);
    expect(stakingWei("2.66739600")).toBe(266_739_600);
    expect(stakingWei(new BigNumber("0.00000001"))).toBe(1);
  });

  it("超过 8 位的尾数向下截断,绝不进位超出可用额", () => {
    expect(stakingWei("1.234567891")).toBe(123_456_789);
  });

  it("非正数 / 非数 / 低于一个协议单位 / 超协议上限 一律抛错", () => {
    expect(() => stakingWei("0")).toThrow("must be positive");
    expect(() => stakingWei("abc")).toThrow("must be positive");
    expect(() => stakingWei("0.000000001")).toThrow("below one protocol unit");
    expect(() => stakingWei("1e13")).toThrow("exceeds protocol maximum");
  });

  it("上限卡在 wei 换算后仍是 safe integer 的那个值,不是官方输入框的 1e12", () => {
    // 90,071,992.54740992 HYPE → 9007199254740991 wei = MAX_SAFE_INTEGER
    expect(stakingWei("90071992.54740991")).toBe(Number.MAX_SAFE_INTEGER);
    expect(() => stakingWei("90071993")).toThrow("exceeds protocol maximum");
    expect(Number.isSafeInteger(stakingWei("90071992.5474099"))).toBe(true);
  });
});

describe("validateStakingAmount", () => {
  it("逐条给出 issue,合法返回 null", () => {
    expect(validateStakingAmount("", "10")).toBe("empty");
    expect(validateStakingAmount("abc", "10")).toBe("nan");
    expect(validateStakingAmount("-1", "10")).toBe("non-positive");
    expect(validateStakingAmount("0.000000001", "10")).toBe("below-minimum");
    expect(validateStakingAmount("11", "10")).toBe("exceeds-maximum");
    expect(validateStakingAmount("10", "10")).toBeNull();
  });

  it("即使上限充足,也不放行超过协议 1e12 的输入", () => {
    expect(validateStakingAmount("1e13", "1e14")).toBe("exceeds-maximum");
    expect(validateStakingAmount("90071993", "1e14")).toBe("exceeds-maximum");
  });
});

describe("quantizeStakingMaximum", () => {
  it("向下量化到 8 位,负数归零", () => {
    expect(quantizeStakingMaximum("1.2345678912").toFixed()).toBe("1.23456789");
    expect(quantizeStakingMaximum("-3").toFixed()).toBe("0");
  });
});
