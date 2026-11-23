import BigNumber from "bignumber.js";

import { LendingAccountState, LendingReserve } from "./LendingModels";

describe("Lending protocol models", () => {
  it("一次性把 reserve 金融字段归一化为 BigNumber", () => {
    const reserve = new LendingReserve({
      token: 7,
      supplyYearlyRate: "0.00123456789",
      borrowYearlyRate: "0.05",
      oraclePx: "12345.678901",
      ltv: "0.65",
      totalSupplied: "999999999999.1234567890",
      totalBorrowed: "12.5",
    });

    expect(reserve.supplyYearlyRate).toEqual(new BigNumber("0.00123456789"));
    expect(reserve.oraclePrice).toEqual(new BigNumber("12345.678901"));
    expect(reserve.ltv).toEqual(new BigNumber("0.65"));
    expect(reserve.totalSupplied).toEqual(new BigNumber("999999999999.1234567890"));
    expect(reserve.borrowYearlyRate).toEqual(new BigNumber("0.05"));
    expect(reserve.totalBorrowed).toEqual(new BigNumber("12.5"));
  });

  it("Reserve Role 由 ltv 判别：ltv > 0 为 collateral，ltv = 0 为 quote", () => {
    const fields = {
      token: 1,
      supplyYearlyRate: "0",
      borrowYearlyRate: "0",
      oraclePx: "1",
      totalSupplied: "0",
      totalBorrowed: "0",
    };
    expect(new LendingReserve({ ...fields, ltv: "0.5" }).role).toBe("collateral");
    expect(new LendingReserve({ ...fields, ltv: "0" }).role).toBe("quote");
  });

  it.each(["NaN", "Infinity", "-1"])("拒绝非法金融字段 %s", (value) => {
    expect(
      () =>
        new LendingReserve({
          token: 1,
          supplyYearlyRate: value,
          borrowYearlyRate: "0",
          oraclePx: "1",
          ltv: "0",
          totalSupplied: "1",
          totalBorrowed: "0",
        }),
    ).toThrow("Invalid lending reserve");
  });

  it("成功 user state 缺 token 表示已知零，未加载则保持 unknown", () => {
    const state = new LendingAccountState([
      { token: 1, supplyBasis: "10", supplyValue: "10.25", borrowBasis: "0", borrowValue: "0" },
    ]);

    expect(state.positionFor(1)?.supplyValue).toEqual(new BigNumber("10.25"));
    expect(state.positionFor(2)?.supplyValue).toEqual(new BigNumber(0));
  });
});
