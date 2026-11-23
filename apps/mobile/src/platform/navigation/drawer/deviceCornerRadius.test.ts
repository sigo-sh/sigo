import { describe, expect, it } from "vitest";

import { deviceCornerRadius, FALLBACK_CORNER_RADIUS } from "./deviceCornerRadius";

describe("deviceCornerRadius — 机型表", () => {
  it("已知机型取表值（横竖屏同值）", () => {
    expect(deviceCornerRadius("ios", 402, 874)).toBe(62);
    expect(deviceCornerRadius("ios", 874, 402)).toBe(62);
    expect(deviceCornerRadius("ios", 393, 852)).toBe(55);
  });

  it("Home 键机型是直角屏", () => {
    expect(deviceCornerRadius("ios", 375, 667)).toBe(0);
  });

  it("同分辨率多个圆角取最小", () => {
    expect(deviceCornerRadius("ios", 375, 812)).toBe(39);
  });

  it("未知机型与 Android 回落保守值，且比任何全面屏 iPhone 表值都小", () => {
    expect(deviceCornerRadius("ios", 500, 1000)).toBe(FALLBACK_CORNER_RADIUS);
    expect(deviceCornerRadius("android", 402, 874)).toBe(FALLBACK_CORNER_RADIUS);
    expect(FALLBACK_CORNER_RADIUS).toBeLessThan(39);
  });
});
