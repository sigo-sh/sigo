import { describe, expect, it } from "vitest";

import { estimateSpotSlippageRatio } from "./SpotSlippageCalculator";

const ASKS = [
  { px: "10", sz: "1" },
  { px: "11", sz: "1" },
];

describe("estimateSpotSlippageRatio", () => {
  it("按买方 asks 吃档均价计算滑点", () => {
    const ratio = estimateSpotSlippageRatio({ levels: ASKS, size: "2", mid: "10" });

    expect(ratio?.toFixed(4)).toBe("0.0500");
  });

  it("深度内：单档吃得下就是首档偏离", () => {
    const ratio = estimateSpotSlippageRatio({ levels: ASKS, size: "0.5", mid: "9.5" });

    // |10 − 9.5| / 9.5
    expect(ratio?.toFixed(6)).toBe("0.052632");
  });

  it("吃穿可见深度：可见部分滑点 × size/filled 线性外推（官方口径）", () => {
    // 可见均价 10.5 ⇒ 5%；size 4 ⇒ ×(4/2) = 10%
    expect(estimateSpotSlippageRatio({ levels: ASKS, size: "4", mid: "10" })?.toString()).toBe(
      "0.1",
    );
  });

  it("sell 吃 bids 同口径", () => {
    const bids = [
      { px: "10", sz: "1" },
      { px: "9", sz: "1" },
    ];
    expect(estimateSpotSlippageRatio({ levels: bids, size: "3", mid: "10" })?.toString()).toBe(
      "0.075",
    );
  });

  it("超大 size 不封顶", () => {
    const ratio = estimateSpotSlippageRatio({ levels: ASKS, size: "999999", mid: "10" });

    expect(ratio?.toFixed(4)).toBe("24999.9750");
  });

  it("无量 / 空盘口 / 档位全脏 / mid 非正 → null", () => {
    expect(estimateSpotSlippageRatio({ levels: ASKS, size: "0", mid: "10" })).toBeNull();
    expect(estimateSpotSlippageRatio({ levels: ASKS, size: "abc", mid: "10" })).toBeNull();
    expect(estimateSpotSlippageRatio({ levels: [], size: "1", mid: "10" })).toBeNull();
    expect(
      estimateSpotSlippageRatio({ levels: [{ px: "abc", sz: "1" }], size: "1", mid: "10" }),
    ).toBeNull();
    expect(estimateSpotSlippageRatio({ levels: ASKS, size: "1", mid: "0" })).toBeNull();
    expect(estimateSpotSlippageRatio({ levels: ASKS, size: "1", mid: "abc" })).toBeNull();
  });

  it("可见成交量 < 1e-6 视同吃不到 → null（对齐官方 N/A 阈值）", () => {
    expect(
      estimateSpotSlippageRatio({ levels: [{ px: "11", sz: "0.0000009" }], size: "1", mid: "10" }),
    ).toBeNull();
    expect(
      estimateSpotSlippageRatio({
        levels: [{ px: "11", sz: "0.000001" }],
        size: "1",
        mid: "10",
      })?.gt(0),
    ).toBe(true);
  });
});
