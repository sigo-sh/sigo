import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { formatCashUsd, formatSignedUsd, formatUsd } from "./myPredictionsViewModel";

// 同一个 `.xx5` 尾数在两个门下方向相反——锁的是「哪一列走哪个门」（ADR-0132 决策 1 / 2）。
describe("金额列的门", () => {
  it("持仓价值 / 成本镜像 Polymarket 权威值：HALF_UP", () => {
    expect(formatUsd(new BigNumber("1234.565"))).toBe("$1,234.57");
  });

  it("盈亏同走镜像门，符号是正交装饰", () => {
    expect(formatSignedUsd(new BigNumber("-0.125"))).toBe("-$0.13");
    expect(formatSignedUsd(new BigNumber("0.125"))).toBe("+$0.13");
  });

  it("可用现金走容量门：FLOOR，不夸大可花的钱", () => {
    expect(formatCashUsd(new BigNumber("1234.569"))).toBe("$1,234.56");
  });
});
