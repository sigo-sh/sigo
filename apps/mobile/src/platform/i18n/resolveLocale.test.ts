import { describe, expect, it } from "vitest";

import { resolvePersistedLocale, resolvePreferredLocale } from "./resolveLocale";

describe("resolvePreferredLocale", () => {
  it.each([
    ["ja-JP", "ja-JP"],
    ["es-MX", "es-LA"],
    ["pt-BR", "pt-PT"],
    ["tl-PH", "fil-PH"],
    // CLDR legacy 码：平台可能回旧写法（`in` = 印尼语、`tl` = 他加禄语），
    // 不认就整批掉回 en-US——印尼语有实装 catalog，不能因为码是旧写法而丢。
    ["in-ID", "id-ID"],
    ["in", "id-ID"],
    ["zh-Hant", "zh-TW"],
    ["zh-HK", "zh-TW"],
    ["zh-SG", "zh-CN"],
    ["unknown", "en-US"],
    [undefined, "en-US"],
  ])("maps %s to %s", (input, expected) => {
    expect(resolvePreferredLocale(input)).toBe(expected);
  });
});

describe("resolvePersistedLocale", () => {
  it("只接受 registry 内 locale，其余回退系统 locale", () => {
    expect(resolvePersistedLocale("ja-JP", "en-US")).toBe("ja-JP");
    expect(resolvePersistedLocale("invalid-locale", "zh-CN")).toBe("zh-CN");
    expect(resolvePersistedLocale(undefined, "zh-CN")).toBe("zh-CN");
  });
});
