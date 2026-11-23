import { describe, expect, it } from "vitest";

import {
  compareRelease,
  compareSemver,
  formatAppVersion,
  parseAppVersion,
  parseUnsupportedBody,
} from "./appVersion";

describe("parseAppVersion", () => {
  it.each([
    ["ios/1.2.3", { platform: "ios", version: "1.2.3" }],
    ["android/0.0.1", { platform: "android", version: "0.0.1" }],
    ["desktop/1.0.1234", { platform: "desktop", version: "1.0.1234" }],
    ["web/19234567890", { platform: "web", version: "19234567890" }],
    ["web/dev", { platform: "web", version: "dev" }],
  ])("%s 解析成功", (raw, expected) => {
    expect(parseAppVersion(raw)).toEqual(expected);
    expect(formatAppVersion(expected as never)).toBe(raw);
  });

  it.each([
    null,
    undefined,
    "",
    "ios",
    "/1.0.0",
    "ios/1.0",
    "ios/1.0.0-beta",
    "ios/01.0.0",
    "ios/dev",
    "web/1.0.0",
    "web/0123",
    "watch/1.0.0",
    `ios/${"1".repeat(70)}`,
  ])("%s 不合形状 = null", (raw) => {
    expect(parseAppVersion(raw)).toBeNull();
  });
});

describe("版本比较", () => {
  it("semver 逐段按数字比", () => {
    expect(compareSemver("1.10.0", "1.9.9")).toBeGreaterThan(0);
    expect(compareSemver("1.0.0", "1.0.0")).toBe(0);
    expect(compareSemver("0.9.99", "1.0.0")).toBeLessThan(0);
  });

  it("发布序号超出 2^53 也按位数 → 字典序比", () => {
    expect(compareRelease("99999999999999999999", "100000000000000000000")).toBeLessThan(0);
    expect(compareRelease("19234567891", "19234567890")).toBeGreaterThan(0);
    expect(compareRelease("42", "42")).toBe(0);
  });
});

describe("parseUnsupportedBody", () => {
  it("只认 CLIENT_VERSION_UNSUPPORTED（WS 升级语义的 UPGRADE_REQUIRED 不算）", () => {
    expect(parseUnsupportedBody({ error: "UPGRADE_REQUIRED" })).toBeNull();
    expect(parseUnsupportedBody("x")).toBeNull();
    expect(
      parseUnsupportedBody({
        error: "CLIENT_VERSION_UNSUPPORTED",
        platform: "ios",
        minVersion: "1.2.0",
      }),
    ).toEqual({ error: "CLIENT_VERSION_UNSUPPORTED", platform: "ios", minVersion: "1.2.0" });
    expect(
      parseUnsupportedBody({
        error: "CLIENT_VERSION_UNSUPPORTED",
        platform: null,
        minVersion: null,
      }),
    ).toEqual({ error: "CLIENT_VERSION_UNSUPPORTED", platform: null, minVersion: null });
  });
});
