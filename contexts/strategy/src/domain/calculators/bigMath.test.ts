import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { exp, ln, pow } from "./bigMath";

// BigNumber 上的对数 / 指数 / 实数次幂（几何年化用，SIGLA-1875）。期望值由 Python `decimal`（80 位精度）独立算出，
// 对到小数点后 20 位。

const at20 = (value: BigNumber) => value.toFixed(20);

describe("ln / exp / pow", () => {
  it("ln：常用值与极大值", () => {
    expect(at20(ln(new BigNumber(2)))).toBe("0.69314718055994530942");
    expect(at20(ln(new BigNumber("0.5")))).toBe("-0.69314718055994530942");
    expect(at20(ln(new BigNumber("1e100")))).toBe("230.25850929940456840180");
    expect(ln(new BigNumber(1)).isZero()).toBe(true);
  });

  it("exp：正负与大指数", () => {
    expect(at20(exp(new BigNumber(1)))).toBe("2.71828182845904523536");
    expect(at20(exp(new BigNumber("-3.5")))).toBe("0.03019738342231850074");
    expect(exp(new BigNumber(200)).precision(16).toExponential()).toBe("7.225973768125749e+86");
  });

  it("pow：实数次幂（几何年化的形状）", () => {
    expect(pow(new BigNumber("1.089"), new BigNumber(365).div(3)).precision(16).toFixed()).toBe(
      "31993.27533819787",
    );
    expect(at20(pow(new BigNumber("0.66"), new BigNumber(365).div(90)))).toBe(
      "0.18541736513106920916",
    );
  });

  it("ln 的定义域：非正数抛错", () => {
    expect(() => ln(new BigNumber(0))).toThrow();
    expect(() => ln(new BigNumber(-1))).toThrow();
  });
});
