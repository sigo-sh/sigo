import { describe, expect, it } from "vitest";

import { supportsLiquidGlass } from "./liquidGlass";

describe("supportsLiquidGlass", () => {
  it("iOS 26 起才有 Liquid Glass", () => {
    expect(supportsLiquidGlass({ OS: "ios", Version: "26.0" })).toBe(true);
    expect(supportsLiquidGlass({ OS: "ios", Version: "27.0" })).toBe(true);
    expect(supportsLiquidGlass({ OS: "ios", Version: "18.4" })).toBe(false);
  });

  it("Android 不模仿玻璃（ADR-0203 决策 9）", () => {
    expect(supportsLiquidGlass({ OS: "android", Version: 36 })).toBe(false);
  });
});
