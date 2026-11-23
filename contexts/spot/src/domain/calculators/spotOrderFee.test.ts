import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { summarizeSpotOrderFee } from "./spotOrderFee";

const rates = { takerRate: "0.0007", makerRate: "0.0004" };

describe("summarizeSpotOrderFee", () => {
  it("taker 档：费用 = 订单价值 × taker 费率", () => {
    const fee = summarizeSpotOrderFee({
      tif: "Ioc",
      orderValue: new BigNumber(100),
      feeRates: rates,
    });
    expect(fee.tier).toBe("taker");
    expect(fee.rate).toBe("0.0007");
    expect(fee.estimated?.toFixed()).toBe("0.07");
  });

  it("ALO 走 maker 档", () => {
    const fee = summarizeSpotOrderFee({
      tif: "Alo",
      orderValue: new BigNumber(100),
      feeRates: rates,
    });
    expect(fee.tier).toBe("maker");
    expect(fee.estimated?.toFixed()).toBe("0.04");
  });

  it("费率未到时不伪造 0：费率与费用同步缺席", () => {
    const fee = summarizeSpotOrderFee({
      tif: "Gtc",
      orderValue: new BigNumber(100),
      feeRates: undefined,
    });
    expect(fee.rate).toBeUndefined();
    expect(fee.estimated).toBeUndefined();
    expect(fee.rates).toEqual({});
  });

  it("订单价值算不出时费用缺席，但费率档照报", () => {
    const fee = summarizeSpotOrderFee({ tif: "Gtc", orderValue: undefined, feeRates: rates });
    expect(fee.rate).toBe("0.0007");
    expect(fee.estimated).toBeUndefined();
  });

  it("费率是负数（rebate 档）时不当成费用印出", () => {
    const fee = summarizeSpotOrderFee({
      tif: "Alo",
      orderValue: new BigNumber(100),
      feeRates: { makerRate: "-0.0001" },
    });
    // 负费率＝返佣，本投影只负责「要花多少」，不把返佣印成费用。
    expect(fee.estimated).toBeUndefined();
  });
});
