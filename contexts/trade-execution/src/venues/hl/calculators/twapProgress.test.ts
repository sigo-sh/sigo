import { describe, expect, it } from "vitest";

import { summarizeTwapSlices } from "./twapProgress";

describe("summarizeTwapSlices", () => {
  it("已成交量 = Σ sz、名义额 = Σ px × sz、均价 = 名义额 ÷ 已成交量", () => {
    const progress = summarizeTwapSlices([
      { px: "2223.2", sz: "0.0053" },
      { px: "2230.0", sz: "0.0047" },
    ]);
    expect(progress.executedSize.toFixed()).toBe("0.01");
    // 2223.2 × 0.0053 + 2230 × 0.0047 = 11.78296 + 10.481
    expect(progress.executedNotional.toFixed()).toBe("22.26396");
    expect(progress.averagePx?.toFixed()).toBe("2226.396");
  });

  it("还没有子单成交：0 / 0、均价 null（不除 0）", () => {
    const progress = summarizeTwapSlices([]);
    expect(progress.executedSize.toFixed()).toBe("0");
    expect(progress.executedNotional.toFixed()).toBe("0");
    expect(progress.averagePx).toBeNull();
  });
});
