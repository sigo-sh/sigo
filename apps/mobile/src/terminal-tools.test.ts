import { describe, expect, test } from "vitest";

import { terminalToolInfo, terminalToolOptions } from "./terminal-tools.ts";

describe("终端页「更多」菜单（IOSTerminal）", () => {
  test("连接中只留复制和回到 Spaces，不给出用不了的读取 / 历史", () => {
    expect(
      terminalToolOptions({
        canRead: false,
        canToggleHistory: false,
        historyOn: false,
        canGoSpaces: true,
      }),
    ).toEqual([
      { value: "copy", label: "复制终端链接" },
      { value: "spaces", label: "回到 Spaces" },
    ]);
  });

  test("观测中给出读取屏幕文字和历史，历史开启时换成平移", () => {
    expect(
      terminalToolOptions({
        canRead: true,
        canToggleHistory: true,
        historyOn: false,
        canGoSpaces: false,
      }),
    ).toEqual([
      { value: "read", label: "读取屏幕文字" },
      { value: "history", label: "滚动终端历史" },
      { value: "copy", label: "复制终端链接" },
    ]);
    expect(
      terminalToolOptions({
        canRead: true,
        canToggleHistory: true,
        historyOn: true,
        canGoSpaces: false,
      }).find(({ value }) => value === "history")?.label,
    ).toBe("平移当前画面");
  });

  test("信息行常显地址与 core；有目录时写明是工作目录而不是 Space", () => {
    expect(
      terminalToolInfo({ address: "t1", coreId: "core-1", folder: undefined, computer: undefined }),
    ).toBe("终端地址 t1 · core core-1");
    expect(
      terminalToolInfo({
        address: "t1",
        coreId: "core-1",
        folder: "sigo",
        computer: "MacBook Pro",
      }),
    ).toBe("终端地址 t1 · core core-1\n工作目录 sigo · MacBook Pro");
  });
});
