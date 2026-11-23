import { describe, expect, it } from "vitest";

import {
  contextThresholdsFor,
  contextThresholdsValid,
  DEFAULT_CONTEXT_THRESHOLDS,
} from "./contextThresholds";

describe("contextThresholdsFor（ADR-0242 §6 / §14）", () => {
  it("托管与自定义端点用托管档，其余 BYOK 档", () => {
    const config = DEFAULT_CONTEXT_THRESHOLDS;
    expect(contextThresholdsFor(config, "hosted", "deepseek")).toBe(config.hosted);
    expect(contextThresholdsFor(config, "byok", "custom")).toBe(config.hosted);
    expect(contextThresholdsFor(config, "byok", "deepseek")).toBe(config.byok);
  });
});

describe("contextThresholdsValid（尾部 + 基线 < 软阈值 < 硬上限）", () => {
  it("两档缺省自洽", () => {
    expect(contextThresholdsValid(DEFAULT_CONTEXT_THRESHOLDS.hosted)).toBe(true);
    expect(contextThresholdsValid(DEFAULT_CONTEXT_THRESHOLDS.byok)).toBe(true);
  });

  it.each([
    ["软阈值 = 硬上限", { softTokens: 80_000, hardTokens: 80_000, tailTokens: 16_000 }],
    // 16K 尾部 + 16K 基线 = 32K，不小于软阈值
    ["尾部 + 基线 = 软阈值", { softTokens: 32_000, hardTokens: 80_000, tailTokens: 16_000 }],
  ])("%s → 不自洽", (_label, thresholds) => {
    expect(contextThresholdsValid(thresholds)).toBe(false);
  });
});
