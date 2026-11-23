import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { resolveWithdrawIntent } from "./withdrawAmount";

describe("resolveWithdrawIntent", () => {
  it.each([
    ["", "required"],
    ["abc", "invalid"],
    ["NaN", "invalid"],
    ["Infinity", "invalid"],
    ["0", "nonPositive"],
    ["-1", "invalid"],
    ["10.000000001", "overAvailable"],
  ] as const)("拒绝输入 %s，并返回 %s", (input, expectedError) => {
    expect(
      resolveWithdrawIntent({ kind: "partial", input, availableToWithdraw: new BigNumber("10") }),
    ).toEqual({ valid: false, error: expectedError });
  });

  it("以 BigNumber 比较最新 Available To Withdraw并输出 canonical decimal string", () => {
    expect(
      resolveWithdrawIntent({
        kind: "partial",
        input: "0001.23000000",
        availableToWithdraw: new BigNumber("1.23000000"),
      }),
    ).toEqual({ valid: true, intent: { kind: "partial", amount: "1.23" } });
  });

  it("MAX 只在正且有限的 Available To Withdraw 已知时发布 full intent", () => {
    expect(
      resolveWithdrawIntent({ kind: "full", availableToWithdraw: new BigNumber("10.00557979") }),
    ).toEqual({ valid: true, intent: { kind: "full" } });
    expect(resolveWithdrawIntent({ kind: "full", availableToWithdraw: undefined })).toEqual({
      valid: false,
      error: "availableUnknown",
    });
    expect(resolveWithdrawIntent({ kind: "full", availableToWithdraw: new BigNumber(0) })).toEqual({
      valid: false,
      error: "nonPositive",
    });
  });
});

describe("resolveWithdrawIntent · 抵押被借款锁住", () => {
  it("手输值超过 Available To Withdraw（即使未超总供给）⇒ overAvailable", () => {
    expect(
      resolveWithdrawIntent({
        kind: "partial",
        input: "0.85",
        availableToWithdraw: new BigNumber("0.78906112"),
      }),
    ).toEqual({ valid: false, error: "overAvailable" });
  });
});
