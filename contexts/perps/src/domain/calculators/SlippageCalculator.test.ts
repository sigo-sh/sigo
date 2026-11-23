import type BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { estimateSlippageRatio } from "./SlippageCalculator";

/** 实测样本（testnet ETH-USDC，2026-08-17 官方页面同帧）：mid 1898.6。 */
const ASKS = [
  { px: "1898.7", sz: "1.4716" },
  { px: "1898.9", sz: "0.0244" },
  { px: "1899.0", sz: "0.0528" },
  { px: "1899.2", sz: "0.7427" },
  { px: "1899.3", sz: "0.5000" },
  { px: "1899.4", sz: "0.6645" },
];
const BIDS = [
  { px: "1898.5", sz: "0.5000" },
  { px: "1898.4", sz: "0.8457" },
  { px: "1898.1", sz: "0.0528" },
];
const MID = "1898.6";

/** 比率 → 官方展示口径（百分比四位小数），断言用。 */
const asPercent = (ratio: BigNumber | null): string | null =>
  ratio === null ? null : ratio.times(100).toFixed(4);

describe("estimateSlippageRatio", () => {
  it("对齐官方实测：3 ETH buy = 0.0200%", () => {
    expect(asPercent(estimateSlippageRatio({ levels: ASKS, size: "3", mid: MID }))).toBe("0.0200");
  });

  it("对齐官方实测：0.05 ETH buy = 半价差 0.0053%", () => {
    expect(asPercent(estimateSlippageRatio({ levels: ASKS, size: "0.05", mid: MID }))).toBe(
      "0.0053",
    );
  });

  it("sell 侧吃 bids，偏离取绝对值（恒非负）", () => {
    const ratio = estimateSlippageRatio({ levels: BIDS, size: "1", mid: MID });
    expect(ratio?.isNegative()).toBe(false);
    // 1 ETH 吃 bids 两档均价 1898.45 ⇒ (1898.6 − 1898.45)/1898.6
    expect(asPercent(ratio)).toBe("0.0079");
  });

  it("恰好吃满可见深度：系数 = 1，不外推", () => {
    // 可见总量 3.456，均价 ≈ 1899.0348 ⇒ (1899.0348 − 1898.6)/1898.6 ≈ 0.0229%
    const ratio = estimateSlippageRatio({ levels: ASKS, size: "3.456", mid: MID });
    expect(asPercent(ratio)).toBe("0.0229");
  });

  it("吃穿可见深度：可见部分滑点 × size/filled 线性外推（官方口径）", () => {
    // 两档 [10×1, 11×1]，mid 10：可见均价 10.5 ⇒ 5%；size 4 ⇒ ×(4/2) = 10%
    const levels = [
      { px: "10", sz: "1" },
      { px: "11", sz: "1" },
    ];
    expect(estimateSlippageRatio({ levels, size: "4", mid: "10" })?.toString()).toBe("0.1");
    // sell 吃 bids 同理：[10×1, 9×1] 均价 9.5，mid 10 ⇒ 5% × 3/2 = 7.5%
    const bids = [
      { px: "10", sz: "1" },
      { px: "9", sz: "1" },
    ];
    expect(estimateSlippageRatio({ levels: bids, size: "3", mid: "10" })?.toString()).toBe("0.075");
  });

  it("超大 size 不封顶（官方 999999 SOL 印 7,234%）", () => {
    // ETH 样本可见深度 3.456 ⇒ 0.0234% × 999999/3.456
    const full = estimateSlippageRatio({ levels: ASKS, size: "3.456", mid: MID });
    const huge = estimateSlippageRatio({ levels: ASKS, size: "999999", mid: MID });
    expect(huge?.toFixed(10)).toBe(full?.times(999999).dividedBy("3.456").toFixed(10));
    expect(huge?.gt(1)).toBe(true);
  });

  it("脏档跳过，按剩余可见档外推", () => {
    const levels = [
      { px: "abc", sz: "1" },
      { px: "11", sz: "0" },
      { px: "11", sz: "1" },
    ];
    // 可见只吃到 11×1：10% × 2/1 = 20%
    expect(estimateSlippageRatio({ levels, size: "2", mid: "10" })?.toString()).toBe("0.2");
  });

  it("无量 / 空盘口 / 档位全脏 → null（UI 空态）", () => {
    expect(estimateSlippageRatio({ levels: ASKS, size: "0", mid: MID })).toBeNull();
    expect(estimateSlippageRatio({ levels: ASKS, size: "", mid: MID })).toBeNull();
    expect(estimateSlippageRatio({ levels: ASKS, size: "abc", mid: MID })).toBeNull();
    expect(estimateSlippageRatio({ levels: [], size: "1", mid: MID })).toBeNull();
    expect(
      estimateSlippageRatio({ levels: [{ px: "abc", sz: "1" }], size: "1", mid: MID }),
    ).toBeNull();
  });

  it("mid 缺失 / 非正 → null（不填 0）", () => {
    expect(estimateSlippageRatio({ levels: ASKS, size: "1", mid: "" })).toBeNull();
    expect(estimateSlippageRatio({ levels: ASKS, size: "1", mid: "0" })).toBeNull();
  });

  it("可见成交量 < 1e-6 视同吃不到 → null（对齐官方 N/A 阈值）", () => {
    expect(
      estimateSlippageRatio({ levels: [{ px: "11", sz: "0.0000009" }], size: "1", mid: "10" }),
    ).toBeNull();
    expect(
      estimateSlippageRatio({ levels: [{ px: "11", sz: "0.000001" }], size: "1", mid: "10" })?.gt(
        0,
      ),
    ).toBe(true);
  });
});
