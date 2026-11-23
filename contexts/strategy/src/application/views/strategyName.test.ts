import { describe, expect, it } from "vitest";

import { isValidStrategyName, STRATEGY_NAME_MAX_LENGTH } from "./strategyName";

// 两壳改名表单的即时校验，与服务端改名同一套规则（去首尾空白后 1–80 字）。
describe("isValidStrategyName", () => {
  it("去首尾空白后 1–80 字", () => {
    expect(isValidStrategyName("BTC trend rider")).toBe(true);
    expect(isValidStrategyName("  x  ")).toBe(true);
    expect(isValidStrategyName("a".repeat(STRATEGY_NAME_MAX_LENGTH))).toBe(true);
  });

  it("空白或超长不合规", () => {
    expect(isValidStrategyName("   ")).toBe(false);
    expect(isValidStrategyName("")).toBe(false);
    expect(isValidStrategyName("a".repeat(STRATEGY_NAME_MAX_LENGTH + 1))).toBe(false);
  });
});
