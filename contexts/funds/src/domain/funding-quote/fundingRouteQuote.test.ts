import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { CctpFundingRoute, HyperEvmFundingRoute, LegacyFundingRoute } from "../FundingRoute";
import {
  depositAmountVerdict,
  fundingRouteQuote,
  withdrawAmountVerdict,
} from "./fundingRouteQuote";

const cctp = {
  id: "cctp",
  balance: { decimals: 6 },
  withdraw: { feeSource: { decimals: 6 } },
} as CctpFundingRoute;
const legacy = {
  id: "legacy-bridge",
  balance: { decimals: 6 },
  deposit: { minimumUsdc: "5" },
  withdraw: { feeUsdc: "1" },
} as LegacyFundingRoute;
const hyperEvm = { id: "hyperevm" } as HyperEvmFundingRoute;

describe("fundingRouteQuote", () => {
  it("CCTP：费用 = Circle 报价，两个方向最低额 = 2×费，净额扣费", () => {
    const deposit = fundingRouteQuote(cctp, "deposit", "0.2");
    expect(deposit?.fee.toFixed()).toBe("0.2");
    expect(deposit?.minimum.toFixed()).toBe("0.4");
    expect(deposit?.netFor("10").toFixed()).toBe("9.8");

    const withdraw = fundingRouteQuote(cctp, "withdraw", "0.2");
    expect(withdraw?.fee.toFixed()).toBe("0.2");
    expect(withdraw?.minimum.toFixed()).toBe("0.4");
    expect(withdraw?.netFor("10").toFixed()).toBe("9.8");
  });

  it("Legacy：充值免费、最低 5；提现费 1、最低 2", () => {
    const deposit = fundingRouteQuote(legacy, "deposit", null);
    expect(deposit?.fee.toFixed()).toBe("0");
    expect(deposit?.minimum.toFixed()).toBe("5");
    expect(deposit?.netFor("10").toFixed()).toBe("10");

    const withdraw = fundingRouteQuote(legacy, "withdraw", null);
    expect(withdraw?.fee.toFixed()).toBe("1");
    expect(withdraw?.minimum.toFixed()).toBe("2");
    expect(withdraw?.netFor("10").toFixed()).toBe("9");
  });

  it("算不出就是 null：CCTP 报价未到、HyperEVM route（不猜默认费、不 throw）", () => {
    expect(fundingRouteQuote(cctp, "deposit", null)).toBeNull();
    expect(fundingRouteQuote(cctp, "withdraw", null)).toBeNull();
    expect(fundingRouteQuote(hyperEvm, "deposit", "0.2")).toBeNull();
    expect(fundingRouteQuote(hyperEvm, "withdraw", null)).toBeNull();
  });
});

describe("depositAmountVerdict", () => {
  const quote = fundingRouteQuote(cctp, "deposit", "0.2");

  it("合法金额：可提交，净额按输入扣费", () => {
    const verdict = depositAmountVerdict("10", quote, new BigNumber("20"));
    expect(verdict.issue).toBeNull();
    expect(verdict.canSubmit).toBe(true);
    expect(verdict.net?.toFixed()).toBe("9.8");
  });

  it("钱包余额未知：不可提交（加载窗口内超余额拦截不能失效）", () => {
    const verdict = depositAmountVerdict("10", quote, null);
    expect(verdict.issue).toBeNull();
    expect(verdict.canSubmit).toBe(false);
  });

  it("超余额 / 低于最低额：字段报错、净额按 0 算", () => {
    const over = depositAmountVerdict("30", quote, "20");
    expect(over.issue).toBe("exceeds-balance");
    expect(over.canSubmit).toBe(false);
    expect(over.net?.toFixed()).toBe("0");
    expect(depositAmountVerdict("0.1", quote, "20").issue).toBe("below-min");
  });

  it("报价未就绪：issue 恒 nan、净额 null、不可提交", () => {
    const verdict = depositAmountVerdict("10", null, "20");
    expect(verdict).toEqual({ issue: "nan", net: null, canSubmit: false });
  });
});

describe("withdrawAmountVerdict", () => {
  const quote = fundingRouteQuote(legacy, "withdraw", null);

  it("合法金额：可提交，净额扣 route 费", () => {
    const verdict = withdrawAmountVerdict("10", quote, new BigNumber("50"));
    expect(verdict.issue).toBeNull();
    expect(verdict.canSubmit).toBe(true);
    expect(verdict.net?.toFixed()).toBe("9");
  });

  it("超出可提上限 / 低于最低额：不可提交、净额按 0 算", () => {
    const over = withdrawAmountVerdict("60", quote, new BigNumber("50"));
    expect(over.issue).toBe("exceeds-max");
    expect(over.canSubmit).toBe(false);
    expect(over.net?.toFixed()).toBe("0");
    expect(withdrawAmountVerdict("1.5", quote, new BigNumber("50")).issue).toBe("below-fee");
  });

  it("报价未就绪：issue 恒 nan、净额 null、不可提交", () => {
    expect(withdrawAmountVerdict("10", null, new BigNumber("50"))).toEqual({
      issue: "nan",
      net: null,
      canSubmit: false,
    });
  });
});
