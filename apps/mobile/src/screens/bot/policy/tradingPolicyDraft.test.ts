import { describe, expect, it } from "vitest";

import { DEFAULT_TRADING_POLICY } from "@sigla/trade-execution/shell";

import { draftOf, policyOf } from "./tradingPolicyDraft";

describe("tradingPolicyDraft", () => {
  it("策略 → 草稿 → 策略原样往返（空杠杆 = 不设，空白名单 = 不限）", () => {
    expect(policyOf(draftOf(DEFAULT_TRADING_POLICY))).toEqual(DEFAULT_TRADING_POLICY);
    expect(draftOf(DEFAULT_TRADING_POLICY)).toMatchObject({ maxLeverage: "", marketAllowlist: "" });
  });

  it("白名单按逗号 / 空格切；整数档非整数落 -1 交服务端 422", () => {
    expect(
      policyOf({
        ...draftOf(DEFAULT_TRADING_POLICY),
        marketAllowlist: " btc, ETH  hype，SOL ",
        dailyActionBudget: "1.5",
        maxLeverage: "5",
      }),
    ).toMatchObject({
      marketAllowlist: ["btc", "ETH", "hype", "SOL"],
      dailyActionBudget: -1,
      maxLeverage: 5,
    });
  });
});
