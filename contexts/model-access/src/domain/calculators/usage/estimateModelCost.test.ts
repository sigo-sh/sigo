import { describe, expect, it } from "vitest";

import { estimateModelCostUsd } from "./estimateModelCost";

const SONNET = { inputPerMTok: "2", cachedInputPerMTok: "0.1", outputPerMTok: "10" };

describe("estimateModelCostUsd", () => {
  it("未命中缓存：输入 × 输入价 + 输出 × 输出价，单价按百万 token", () => {
    // 1200 × 2 / 1e6 + 300 × 10 / 1e6 = 0.0024 + 0.003
    expect(
      estimateModelCostUsd(SONNET, { inputTokens: 1200, cachedTokens: 0, outputTokens: 300 }),
    ).toBe("0.0054");
  });

  it("缓存命中部分按缓存读价计，其余按输入价计", () => {
    // 200 × 2 + 1000 × 0.1 + 50 × 10 = 400 + 100 + 500 → / 1e6
    expect(
      estimateModelCostUsd(SONNET, { inputTokens: 1200, cachedTokens: 1000, outputTokens: 50 }),
    ).toBe("0.001");
  });

  it("十进制精确：不出现浮点尾差", () => {
    const pricing = { inputPerMTok: "0.1", cachedInputPerMTok: "0.01", outputPerMTok: "0.5" };
    expect(
      estimateModelCostUsd(pricing, { inputTokens: 3, cachedTokens: 0, outputTokens: 3 }),
    ).toBe("0.0000018");
  });

  it("缓存数大于输入总数（provider 口径不一）：按输入总数封顶", () => {
    expect(
      estimateModelCostUsd(SONNET, { inputTokens: 100, cachedTokens: 500, outputTokens: 0 }),
    ).toBe("0.00001");
  });
});
