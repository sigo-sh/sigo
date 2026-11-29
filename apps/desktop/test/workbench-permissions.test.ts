import { describe, expect, test } from "vitest";

import { grantsWorkbenchPermission } from "../src/workbench-permissions.ts";

// 工作台会话的权限（SIGO-187）：只放行终端渲染器读本机字体（`local-fonts`，queryLocalFonts），且只对工作台自己的
// 页面；其余权限一律拒绝，与之前「全部拒绝」一致。
const isWorkbench = (url: string) => url.startsWith("sigo-workbench://app/");

describe("grantsWorkbenchPermission", () => {
  test.each([
    ["local-fonts", "sigo-workbench://app/", true],
    ["local-fonts", "https://evil.example/", false],
    ["local-fonts", "", false],
    ["notifications", "sigo-workbench://app/", false],
    ["media", "sigo-workbench://app/", false],
    ["clipboard-read", "sigo-workbench://app/", false],
  ])("%s @ %s → %s", (permission, origin, expected) => {
    expect(grantsWorkbenchPermission(permission, origin, isWorkbench)).toBe(expected);
  });
});
