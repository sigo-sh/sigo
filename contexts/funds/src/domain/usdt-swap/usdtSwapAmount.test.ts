import { describe, expect, it } from "vitest";

import { toUsdtUnits, usdtSwapOutputCoversDeposit, validateUsdtSwapAmount } from "./usdtSwapAmount";

describe("validateUsdtSwapAmount", () => {
  it.each([
    ["", "empty"],
    ["abc", "nan"],
    ["0", "nan"],
    ["-1", "nan"],
    ["5.0000001", "too-precise"],
    ["4.99", "below-minimum"],
    ["10.01", "exceeds-balance"],
    ["5", null],
    ["10", null],
  ] as const)("%s ⇒ %s", (amount, issue) => {
    expect(validateUsdtSwapAmount(amount, "5", "10", 6)).toBe(issue);
  });

  it("余额未知时不判超额", () => {
    expect(validateUsdtSwapAmount("1000", "5", null, 6)).toBeNull();
  });
});

describe("toUsdtUnits", () => {
  it("human → 6 位最小单位，无浮点漂移", () => {
    expect(toUsdtUnits("5.123456", 6)).toBe(5_123_456n);
    expect(toUsdtUnits("0.1", 6) + toUsdtUnits("0.2", 6)).toBe(300_000n);
  });
});

describe("usdtSwapOutputCoversDeposit", () => {
  it("最坏到手额 ≥ deposit 最小额才放行；最小额未知 fail closed", () => {
    expect(usdtSwapOutputCoversDeposit("5", "5")).toBe(true);
    expect(usdtSwapOutputCoversDeposit("4.961814", "5")).toBe(false);
    expect(usdtSwapOutputCoversDeposit("100", null)).toBe(false);
  });
});
