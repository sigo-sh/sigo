import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  formatEarnHealthFactor,
  formatEarnLiquidationPrice,
  formatEarnOraclePrice,
  formatEarnRate,
} from "./earnDisplayFormat";

describe("Earn 展示格式化", () => {
  it("LTV / APY 比率 ×100 后两位百分数", () => {
    expect(formatEarnRate(new BigNumber("0.65"))).toBe("65.00%");
    expect(formatEarnRate(new BigNumber("0.011534"))).toBe("1.15%");
  });

  it("oracle price 千分位 + 两位四舍五入", () => {
    expect(formatEarnOraclePrice(new BigNumber("1234.565"))).toBe("$1,234.57");
  });

  it("清算价：none ⇒ N/A，unknown ⇒ --，有值按 HL perp 价格规则", () => {
    expect(formatEarnLiquidationPrice({ kind: "none" }, 2)).toBe("N/A");
    expect(formatEarnLiquidationPrice(undefined, 2)).toBe("--");
    expect(
      formatEarnLiquidationPrice({ kind: "price", value: new BigNumber("12.345678") }, 2),
    ).toBe("$12.345");
  });

  it("health factor 已是百分数单位；unknown 显示 --", () => {
    expect(formatEarnHealthFactor(new BigNumber("123.456"))).toBe("123.46%");
    expect(formatEarnHealthFactor(undefined)).toBe("--");
  });
});
