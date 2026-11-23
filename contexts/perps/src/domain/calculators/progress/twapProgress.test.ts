import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { twapProgress } from "./twapProgress";

const bn = (value: string) => new BigNumber(value);

describe("twapProgress", () => {
  it("成交进度 = 已成交 / 总量，运行进度 = 已运行秒 / 总秒", () => {
    const progress = twapProgress({
      executedSize: bn("2.5"),
      size: bn("10"),
      elapsedSeconds: 30,
      totalSeconds: 120,
    });
    expect(progress.filledPercent.toFixed()).toBe("25");
    expect(progress.elapsedPercent).toBe(25);
  });

  it("总量为 0 / 总时长为 0 时都落 0，不出 NaN", () => {
    const progress = twapProgress({
      executedSize: bn("1"),
      size: bn("0"),
      elapsedSeconds: 5,
      totalSeconds: 0,
    });
    expect(progress.filledPercent.toFixed()).toBe("0");
    expect(progress.elapsedPercent).toBe(0);
  });

  it("成交进度钳在 [0, 100]", () => {
    expect(
      twapProgress({
        executedSize: bn("12"),
        size: bn("10"),
        elapsedSeconds: 0,
        totalSeconds: 1,
      }).filledPercent.toFixed(),
    ).toBe("100");
    expect(
      twapProgress({
        executedSize: bn("-1"),
        size: bn("10"),
        elapsedSeconds: 0,
        totalSeconds: 1,
      }).filledPercent.toFixed(),
    ).toBe("0");
  });
});
