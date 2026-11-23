import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  assertInternalTransferAmount,
  previewInternalTransferBalances,
  validateInternalTransferAmount,
} from "./internalTransferAmount";

describe("validateInternalTransferAmount", () => {
  it.each([
    ["", "empty"],
    ["abc", "nan"],
    ["Infinity", "nan"],
    [new BigNumber(Number.NaN), "nan"],
    ["0", "non-positive"],
    ["0.0000001", "non-positive"],
    ["-1", "non-positive"],
    ["10.000001", "exceeds-balance"],
  ] as const)("金额 %s 返回 %s", (amount, expected) => {
    expect(validateInternalTransferAmount(amount, new BigNumber("10"))).toBe(expected);
  });

  it("有限正数且不超过来源余额时合法", () => {
    expect(validateInternalTransferAmount("10", new BigNumber("10"))).toBeNull();
  });
});

describe("assertInternalTransferAmount", () => {
  it("合法金额按 USDC 6 位精度向下截断", () => {
    expect(assertInternalTransferAmount("1.23456789", new BigNumber("2")).toFixed()).toBe(
      "1.234567",
    );
  });

  it("非法金额抛出可行动错误", () => {
    expect(() => assertInternalTransferAmount("11", new BigNumber("10"))).toThrow(
      "Transfer amount 11 exceeds available balance 10 USDC",
    );
  });
});

describe("previewInternalTransferBalances", () => {
  const balances = { perps: new BigNumber("812.7"), spot: new BigNumber("63.67") };

  it("Perps → Spot：转出侧减、转入侧加（6dp 向下截断）", () => {
    const after = previewInternalTransferBalances("100.1234567", "perps-to-spot", balances);
    expect(after.perps.toFixed()).toBe("712.576544");
    expect(after.spot.toFixed()).toBe("163.793456");
  });

  it("超额按转出侧可用额封顶，空 / 非法按 0", () => {
    const capped = previewInternalTransferBalances("999", "spot-to-perps", balances);
    expect(capped.spot.toFixed()).toBe("0");
    expect(capped.perps.toFixed()).toBe("876.37");
    expect(previewInternalTransferBalances("", "perps-to-spot", balances)).toEqual(balances);
    expect(previewInternalTransferBalances("abc", "perps-to-spot", balances).perps.toFixed()).toBe(
      "812.7",
    );
  });
});
