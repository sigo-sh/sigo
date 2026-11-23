// compactUsd 行为测试（mobile-markets-screen issue 02 必测）—— 只验外部行为：BigNumber → 紧凑 USD 串。
// 档位边界（1e9/1e6/1e3）与小数位对照设计稿 data.jsx fmt.compact（B/M 两位、K 一位）。
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { compactUsd } from "./compactUsd";

const bn = (v: string | number) => new BigNumber(v);

describe("compactUsd", () => {
  it("十亿档 B（两位小数）", () => {
    expect(compactUsd(bn(4.21e9))).toBe("$4.21B");
    expect(compactUsd(bn("1310000000"))).toBe("$1.31B");
  });

  it("百万档 M（两位小数）", () => {
    expect(compactUsd(bn(512e6))).toBe("$512.00M");
    expect(compactUsd(bn(331e6))).toBe("$331.00M");
  });

  it("千档 K（一位小数）", () => {
    expect(compactUsd(bn(2500))).toBe("$2.5K");
    expect(compactUsd(bn(845000))).toBe("$845.0K");
  });

  it("千以下取整", () => {
    expect(compactUsd(bn(999))).toBe("$999");
    expect(compactUsd(bn(0))).toBe("$0");
    expect(compactUsd(bn(12.7))).toBe("$13");
  });

  it("档位边界恰好落正确档", () => {
    expect(compactUsd(bn(1e9))).toBe("$1.00B");
    expect(compactUsd(bn(1e6))).toBe("$1.00M");
    expect(compactUsd(bn(1e3))).toBe("$1.0K");
  });

  it("负值前置负号", () => {
    expect(compactUsd(bn(-2.5e9))).toBe("-$2.50B");
    expect(compactUsd(bn(-500))).toBe("-$500");
  });

  it("NaN / 非有限 → —", () => {
    expect(compactUsd(bn(NaN))).toBe("—");
    expect(compactUsd(new BigNumber("abc"))).toBe("—");
  });
});
