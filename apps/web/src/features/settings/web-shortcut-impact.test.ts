import { expect, test } from "vitest";

import {
  isDesktopMacBrowser,
  webShortcutImpact,
  webShortcutImpacts,
} from "./web-shortcut-impact.ts";

const base = { host: "web", platform: "macos", apple: true } as const;
const press = {
  key: "f",
  code: "KeyF",
  metaKey: true,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
};

test("按浏览器列出已知覆盖，未知浏览器不猜测", () => {
  expect(webShortcutImpact({ ...base, browser: "chromium" }, press, true)).toBe("浏览器页面查找");
  expect(
    webShortcutImpact({ ...base, browser: "firefox" }, { ...press, key: "j", code: "KeyJ" }, true),
  ).toBe("浏览器下载列表");
  expect(
    webShortcutImpact({ ...base, browser: "chromium" }, { ...press, key: "j", code: "KeyJ" }, true),
  ).toBeUndefined();
  expect(
    webShortcutImpact(
      { ...base, browser: "safari" },
      { ...press, key: "D", code: "KeyD", shiftKey: true },
      true,
    ),
  ).toBe("加入阅读列表");
  expect(webShortcutImpacts({ ...base, browser: "other" }, true)).toEqual([]);
});

test("移动 Apple 身份和伪装 Mac 的触屏设备不推断桌面浏览器行为", () => {
  const mobile = { ...base, platform: "other", browser: "safari" } as const;
  expect(isDesktopMacBrowser(mobile, "iPad", 5)).toBe(false);
  expect(webShortcutImpacts(mobile, false)).toEqual([]);
  expect(isDesktopMacBrowser(base, "MacIntel", 5)).toBe(false);
  expect(webShortcutImpacts({ ...base, browser: "safari" }, false)).toEqual([]);
  expect(isDesktopMacBrowser(base, "MacIntel", 0)).toBe(true);
});
