import { describe, expect, test } from "vitest";

import { isApiPath, readComputerPath } from "../src/workbench-paths.ts";

// 桌面工作台协议的路径分流（ADR-0011、SIGO-118 B2/B3）：`/api/` 是唯一的非页面前缀，编码写法和多余的斜杠都不能
// 把接口路径变成页面路径拿到 SPA 壳；`/api/computers/<环境 id>/…` 只认合法的环境 id。

const COMPUTER = "0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d";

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

describe("readComputerPath", () => {
  test.each([
    [`/api/computers/${COMPUTER}/terminals`, { environmentId: COMPUTER, path: "/api/terminals" }],
    [
      `/api/computers/${COMPUTER}/inbox/stream`,
      { environmentId: COMPUTER, path: "/api/inbox/stream" },
    ],
    ["/api/computers/not-a-computer/terminals", undefined],
    [`/api/computers/${COMPUTER}`, undefined],
    [`/api/computers/${COMPUTER}/`, undefined],
    [`/api/computers//terminals`, undefined],
    [`/api/terminals`, undefined],
  ])("%s", (pathname, expected) => {
    expect(readComputerPath(pathname)).toEqual(expected);
  });
});
