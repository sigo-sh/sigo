import { describe, expect, it } from "vitest";

import { referralDiscountedFeeRates } from "./referralDiscountedFeeRates";

describe("referralDiscountedFeeRates", () => {
  it("taker / 正 maker 均乘 (1 - activeReferralDiscount)，与官方 0.0432% / 0.0144% 一致", () => {
    expect(
      referralDiscountedFeeRates({ takerRate: "0.00045", makerRate: "0.00015" }, "0.04"),
    ).toEqual({ takerRate: "0.000432", makerRate: "0.000144" });
  });

  it("maker 返佣（≤ 0）不打折", () => {
    expect(
      referralDiscountedFeeRates({ takerRate: "0.00024", makerRate: "-0.00002" }, "0.04"),
    ).toEqual({ takerRate: "0.0002304", makerRate: "-0.00002" });
    expect(
      referralDiscountedFeeRates({ takerRate: "0.00024", makerRate: "0" }, "0.04").makerRate,
    ).toBe("0");
  });

  it("未绑码（折扣 0）原样返回", () => {
    expect(
      referralDiscountedFeeRates({ takerRate: "0.00045", makerRate: "0.00015" }, "0.0"),
    ).toEqual({ takerRate: "0.00045", makerRate: "0.00015" });
  });
});
