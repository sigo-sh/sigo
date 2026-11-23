import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { formatOutcomeEndTime, multiplierText } from "./outcomeDetailFormat";

describe("multiplierText", () => {
  it("1 / 概率 → 两位小数倍数；缺失 / 非正 → —", () => {
    expect(multiplierText(new BigNumber("1.31"))).toBe("1.31x");
    expect(multiplierText(new BigNumber("4.2727"))).toBe("4.27x");
    expect(multiplierText(undefined)).toBe("—");
    expect(multiplierText(new BigNumber(0))).toBe("—");
  });
});

describe("formatOutcomeEndTime", () => {
  it("没有结算时刻依据（非 recurring）→ undefined，不猜时间", () => {
    expect(formatOutcomeEndTime(undefined, "en-US")).toBeUndefined();
    expect(formatOutcomeEndTime(Number.NaN, "en-US")).toBeUndefined();
  });

  it("有 epoch ms → 本地化日期时间串", () => {
    const text = formatOutcomeEndTime(Date.UTC(2026, 9, 22, 11, 0), "en-US");
    expect(text).toMatch(/Oct\s+2[12]/);
  });
});
