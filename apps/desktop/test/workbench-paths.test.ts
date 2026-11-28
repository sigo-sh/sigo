import { describe, expect, test } from "vitest";

import { isApiPath } from "../src/workbench-paths.ts";

// 桌面工作台协议的路径分流（ADR-0011、SIGO-118 B2/B3）：`/api/` 是唯一的非页面前缀，编码写法和多余的斜杠都不能
// 把接口路径变成页面路径拿到 SPA 壳。

describe("isApiPath", () => {
  test.each([
    ["/api", true],
    ["/api/", true],
    ["/api/terminals", true],
    ["/API/terminals", true],
    ["/%61pi/terminals", true],
    ["//api/terminals", true],
    ["///api", true],
    ["/apix/terminals", false],
    ["/assets/api.js", false],
    ["/", false],
    ["", false],
    ["/computers/x/api", false],
    ["/%E0%A4%A/api", false],
  ])("%s → %s", (pathname, expected) => {
    expect(isApiPath(pathname)).toBe(expected);
  });
});
