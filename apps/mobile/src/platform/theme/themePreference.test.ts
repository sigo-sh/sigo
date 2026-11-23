import { describe, expect, it } from "vitest";

import {
  isThemePreference,
  resolvePersistedThemePreference,
  resolveTheme,
  THEME_PREFERENCES,
} from "./themePreference";

describe("THEME_PREFERENCES", () => {
  it("是 system / light / dark 三档且 system 在首位（默认档）", () => {
    expect([...THEME_PREFERENCES]).toEqual(["system", "light", "dark"]);
  });
});

describe("isThemePreference", () => {
  it.each([
    ["system", true],
    ["light", true],
    ["dark", true],
    ["Dark", false],
    ["", false],
    [undefined, false],
    [null, false],
    [1, false],
    [{ preference: "dark" }, false],
  ])("%s → %s", (value, expected) => {
    expect(isThemePreference(value)).toBe(expected);
  });
});

describe("resolvePersistedThemePreference", () => {
  it("认合法持久值", () => {
    expect(resolvePersistedThemePreference("light")).toBe("light");
    expect(resolvePersistedThemePreference("dark")).toBe("dark");
    expect(resolvePersistedThemePreference("system")).toBe("system");
  });

  it("无值 / 非法值 / 读失败（undefined）一律安全降级 system，不卡 bootstrap", () => {
    expect(resolvePersistedThemePreference(undefined)).toBe("system");
    expect(resolvePersistedThemePreference(null)).toBe("system");
    expect(resolvePersistedThemePreference("solarized")).toBe("system");
    expect(resolvePersistedThemePreference(0)).toBe("system");
  });
});

describe("resolveTheme", () => {
  it("system 档跟随 OS appearance", () => {
    expect(resolveTheme("system", "light")).toBe("light");
    expect(resolveTheme("system", "dark")).toBe("dark");
  });

  it("OS appearance 读不出来时 system 兜底 dark（App 历史默认，避免首帧白闪）", () => {
    expect(resolveTheme("system", null)).toBe("dark");
    expect(resolveTheme("system", undefined)).toBe("dark");
  });

  it("显式 light / dark 完全忽略 OS appearance", () => {
    expect(resolveTheme("light", "dark")).toBe("light");
    expect(resolveTheme("light", null)).toBe("light");
    expect(resolveTheme("dark", "light")).toBe("dark");
    expect(resolveTheme("dark", undefined)).toBe("dark");
  });
});
