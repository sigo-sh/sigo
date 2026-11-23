// compactAmount 行为测试（SIGLA-545 从 compactUsd 抽出的档位阶梯）——只验外部行为：BigNumber → 紧凑量级串。
// 档位边界（1e9/1e6/1e3）与小数位对照设计稿 data.jsx fmt.compact（B/M 两位、K 一位）；不带货币符号。
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it } from "vitest";

import { DEFAULT_NUMBER_FORMAT, numberFormatConfig } from "@sigla/shared-kernel";

import { compactAmount } from "./compactAmount";

const bn = (v: string | number) => new BigNumber(v);

describe("compactAmount", () => {
  it("三档阶梯与小数位", () => {
    expect(compactAmount(bn("1310000000"))).toBe("1.31B");
    expect(compactAmount(bn(1.29e6))).toBe("1.29M");
    expect(compactAmount(bn(845000))).toBe("845.0K");
    expect(compactAmount(bn(999))).toBe("999");
  });

  it("档位边界恰好落正确档", () => {
    expect(compactAmount(bn(1e9))).toBe("1.00B");
    expect(compactAmount(bn(1e6))).toBe("1.00M");
    expect(compactAmount(bn(1e3))).toBe("1.0K");
  });

  it("负值前置负号（compactUsd 靠它把 $ 插在负号之后）", () => {
    expect(compactAmount(bn(-2.5e9))).toBe("-2.50B");
    expect(compactAmount(bn(-500))).toBe("-500");
  });

  it("NaN / 非有限 → —", () => {
    expect(compactAmount(bn(NaN))).toBe("—");
    expect(compactAmount(new BigNumber("abc"))).toBe("—");
  });

  describe("数字格式偏好（SIGLA-1084）", () => {
    afterEach(() => numberFormatConfig.set(DEFAULT_NUMBER_FORMAT));

    it("小数点跟偏好档，后缀不动", () => {
      numberFormatConfig.set("1.234,56");
      expect(compactAmount(bn("1310000000"))).toBe("1,31B");
      expect(compactAmount(bn(845000))).toBe("845,0K");
      expect(compactAmount(bn(-2.5e9))).toBe("-2,50B");
    });
  });
});
