import { describe, expect, it } from "vitest";

import { estimatedYearlyRewardHype } from "./estimatedYearlyReward";

describe("estimatedYearlyRewardHype", () => {
  it("金额 × APR% ÷ 100，4 位小数向下取", () => {
    expect(estimatedYearlyRewardHype("100", "2.35")?.toFixed()).toBe("2.35");
    expect(estimatedYearlyRewardHype("1", "2.34567")?.toFixed()).toBe("0.0234");
  });

  it("缺 APR 样本不伪造成 0", () => {
    expect(estimatedYearlyRewardHype("100", null)).toBeNull();
  });

  it("空金额按 0 算", () => {
    expect(estimatedYearlyRewardHype("", "3")?.toFixed()).toBe("0");
  });
});
