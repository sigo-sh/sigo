import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  assertWithdrawAmount,
  minimumWithdrawUsdc,
  netWithdrawUsdc,
  quantizeWithdrawMaximum,
  WITHDRAW_FEE_USDC,
} from "./withdrawAmount";
import { InvalidWithdrawAmountError } from "./WithdrawError";

describe("quantizeWithdrawMaximum", () => {
  it("按 withdraw3 的 6 位精度向下量化，绝不超过 raw 可提额", () => {
    expect(quantizeWithdrawMaximum("528.13503119").toFixed()).toBe("528.135031");
    expect(quantizeWithdrawMaximum("363.82155119").toFixed()).toBe("363.821551");
  });

  it("负数可提额 clamp 为 0", () => {
    expect(quantizeWithdrawMaximum("-0.000001").toFixed()).toBe("0");
  });
});

describe("assertWithdrawAmount", () => {
  it("合法金额：返回截断到 6 位小数的 BigNumber", () => {
    expect(assertWithdrawAmount("10.1234567", "100").toFixed()).toBe("10.123456");
    expect(assertWithdrawAmount("2", "100").toFixed()).toBe("2");
  });

  it("等于可提总额：通过（边界含）", () => {
    expect(assertWithdrawAmount("100", "100").toFixed()).toBe("100");
  });

  it("无法解析（abc / 空串 / null）：抛 nan", () => {
    for (const v of ["abc", "", null]) {
      try {
        assertWithdrawAmount(v, "100");
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(InvalidWithdrawAmountError);
        expect((e as InvalidWithdrawAmountError).reason).toBe("nan");
      }
    }
  });

  it("小于 2 × 固定费（1.999999 / 1 / 0）：抛 below-fee", () => {
    for (const v of ["1.999999", WITHDRAW_FEE_USDC, "0"]) {
      try {
        assertWithdrawAmount(v, "100");
        expect.unreachable();
      } catch (e) {
        expect((e as InvalidWithdrawAmountError).reason).toBe("below-fee");
      }
    }
  });

  it("等于 2 × 固定费时通过，净到手 1 USDC", () => {
    const minimum = minimumWithdrawUsdc();

    expect(minimum.toFixed()).toBe("2");
    expect(assertWithdrawAmount(minimum, "100").toFixed()).toBe("2");
    expect(netWithdrawUsdc(minimum).toFixed()).toBe("1");
  });

  it("超过可提总额：抛 exceeds-max", () => {
    try {
      assertWithdrawAmount("100.000001", "100");
      expect.unreachable();
    } catch (e) {
      expect((e as InvalidWithdrawAmountError).reason).toBe("exceeds-max");
    }
  });
});

describe("netWithdrawUsdc", () => {
  it("净额 = 金额 − 1 USDC 固定费", () => {
    expect(netWithdrawUsdc("10").toFixed()).toBe("9");
    expect(netWithdrawUsdc(new BigNumber("1.25")).toFixed()).toBe("0.25");
  });

  it("金额不足固定费时净额为 0（不为负）", () => {
    expect(netWithdrawUsdc("0.4").toFixed()).toBe("0");
  });
});
