import { describe, expect, test } from "vitest";

import {
  isShortcutId,
  matchShortcut,
  matchesTerminalEntry,
  matchesTerminalExit,
  isWebHostKey,
  matchWebShortcut,
  SHORTCUTS,
  shortcutAccelerator,
  shortcutById,
  shortcutLabel,
  type KeyPress,
} from "./index.ts";

describe("终端焦点键与浏览器保留键", () => {
  test("地址栏与标签键按浏览器和精确修饰键放行", () => {
    const chrome = { browser: "chromium", platform: "linux" } as const;
    const firefox = { browser: "firefox", platform: "linux" } as const;
    const key = (name: string, code: string, mods: Parameters<typeof press>[1]) => ({
      ...press(code, mods),
      key: name,
    });
    const ctrl = { ctrlKey: true };
    const alt = { altKey: true };
    for (const event of [
      key("F4", "F4", ctrl),
      key("F5", "F5", ctrl),
      key("F6", "F6", {}),
      key("d", "KeyD", alt),
      key("e", "KeyE", ctrl),
    ])
      expect(isWebHostKey(event, false, chrome)).toBe(true);
    expect(isWebHostKey(key("1", "Digit1", alt), false, firefox)).toBe(true);
    expect(isWebHostKey(key("1", "Digit1", alt), false, chrome)).toBe(false);
    expect(isWebHostKey(key("1", "Digit1", alt), false, { ...firefox, platform: "windows" })).toBe(
      false,
    );
    const macNext = key("ArrowRight", "ArrowRight", { altKey: true, metaKey: true });
    expect(isWebHostKey(macNext, true, { ...chrome, platform: "macos" })).toBe(true);
    expect(isWebHostKey(macNext, true, { browser: "safari", platform: "macos" })).toBe(false);
    expect(isWebHostKey(key("F4", "F4", { ...ctrl, shiftKey: true }), false, chrome)).toBe(false);
    expect(isWebHostKey(key("E", "KeyE", { ...ctrl, shiftKey: true }), false, chrome)).toBe(false);
    expect(isWebHostKey(key("D", "KeyD", { ...alt, shiftKey: true }), false, chrome)).toBe(false);
    expect(isWebHostKey(key("F6", "F6", { shiftKey: true }), false, chrome)).toBe(false);
  });
  test("精确 Enter 进入、桌面 Shift+Escape 退出，额外修饰不会命中", () => {
    const escape = press("Escape", { shiftKey: true });
    expect(matchesTerminalExit({ ...escape, key: "Escape" }, "Escape")).toBe(true);
    for (const extra of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
      expect(matchesTerminalExit({ ...escape, ...extra, key: "Escape" }, "Escape")).toBe(false);
      expect(matchesTerminalEntry({ ...press("Enter"), ...extra, key: "Enter" })).toBe(false);
    }
    expect(matchesTerminalEntry({ ...press("Enter"), key: "Enter" })).toBe(true);
    expect(matchesTerminalExit({ ...press("Escape"), key: "Escape" }, "Escape")).toBe(false);
  });

  test("Web 保留打印、工具和地址栏，分屏只匹配已声明的焦点键", () => {
    for (const [key, code, modifiers] of [
      ["P", "KeyP", { ctrlKey: true, shiftKey: true }],
      ["J", "KeyJ", { ctrlKey: true, shiftKey: true }],
      ["t", "KeyT", { ctrlKey: true }],
      ["l", "KeyL", { ctrlKey: true }],
      ["Tab", "Tab", { ctrlKey: true }],
      ["+", "Equal", { ctrlKey: true }],
      ["F12", "F12", {}],
    ] as const) {
      const event = { ...press(code, modifiers), key };
      expect(isWebHostKey(event, false)).toBe(true);
      expect(matchWebShortcut(event, false)).toBeUndefined();
    }
    expect(
      matchWebShortcut({ ...press("KeyO", { ctrlKey: true, shiftKey: true }), key: "O" }, false),
    ).toBe("split-right");
    expect(isWebHostKey({ ...press("KeyK", { metaKey: true }), key: "k" }, true)).toBe(true);
    expect(
      matchWebShortcut({ ...press("KeyK", { metaKey: true }), key: "k" }, true),
    ).toBeUndefined();
  });
});

function press(code: string, keys: Partial<Omit<KeyPress, "code">> = {}): KeyPress {
  return { code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...keys };
}

describe("登记表", () => {
  test("每个 id、每个平台的键位都只出现一次", () => {
    expect(new Set(SHORTCUTS.map(({ id }) => id)).size).toBe(SHORTCUTS.length);
    for (const apple of [true, false]) {
      const accelerators = SHORTCUTS.map((shortcut) => shortcutAccelerator(shortcut, apple));
      expect(new Set(accelerators).size).toBe(SHORTCUTS.length);
    }
  });

  test("键位表按路线文档：⌘K ⌘J ⌘T ⌘D ⇧⌘D ⌘W ⌘\\ ⌘,", () => {
    expect(SHORTCUTS.map((shortcut) => [shortcut.id, shortcutLabel(shortcut, true)])).toEqual([
      ["settings", "⌘,"],
      ["command-palette", "⌘K"],
      ["toggle-sidebar", "⌘\\"],
      ["next-attention", "⌘J"],
      ["new-terminal", "⌘T"],
      ["split-right", "⌘D"],
      ["split-down", "⇧⌘D"],
      ["close-pane", "⌘W"],
    ]);
  });

  test("id 校验只认登记过的", () => {
    expect(isShortcutId("next-attention")).toBe(true);
    expect(isShortcutId("next")).toBe(false);
    expect(isShortcutId(undefined)).toBe(false);
  });
});

describe("matchShortcut", () => {
  test("Apple：⌘ 加物理键位，⇧ 区分拆分方向", () => {
    expect(matchShortcut(press("KeyJ", { metaKey: true }), true)).toBe("next-attention");
    expect(matchShortcut(press("KeyD", { metaKey: true }), true)).toBe("split-right");
    expect(matchShortcut(press("KeyD", { metaKey: true, shiftKey: true }), true)).toBe(
      "split-down",
    );
    expect(matchShortcut(press("Backslash", { metaKey: true }), true)).toBe("toggle-sidebar");
  });

  test("终端控制键和没登记的组合不匹配", () => {
    for (const apple of [true, false]) {
      expect(matchShortcut(press("KeyC", { ctrlKey: true }), apple)).toBeUndefined();
      expect(matchShortcut(press("KeyJ", { ctrlKey: true }), apple)).toBeUndefined();
      expect(matchShortcut(press("KeyD", { ctrlKey: true }), apple)).toBeUndefined();
      expect(matchShortcut(press("Escape"), apple)).toBeUndefined();
      expect(matchShortcut(press("KeyJ", { altKey: true }), apple)).toBeUndefined();
      expect(matchShortcut(press("KeyJ"), apple)).toBeUndefined();
    }
    expect(matchShortcut(press("KeyJ", { metaKey: true, altKey: true }), true)).toBeUndefined();
    expect(matchShortcut(press("KeyC", { metaKey: true }), true)).toBeUndefined();
  });

  test("其他平台用 Ctrl+Shift，带 ⇧ 的再加 Alt", () => {
    expect(matchShortcut(press("KeyJ", { ctrlKey: true, shiftKey: true }), false)).toBe(
      "next-attention",
    );
    expect(
      matchShortcut(press("KeyD", { ctrlKey: true, shiftKey: true, altKey: true }), false),
    ).toBe("split-down");
    expect(matchShortcut(press("KeyJ", { metaKey: true }), false)).toBeUndefined();
  });

  test("输入法组字中不匹配", () => {
    expect(matchShortcut(press("KeyJ", { metaKey: true, isComposing: true }), true)).toBe(
      undefined,
    );
  });
});

describe("加速键与提示文字", () => {
  test("Electron accelerator", () => {
    expect(shortcutAccelerator(shortcutById("next-attention"), true)).toBe("Command+J");
    expect(shortcutAccelerator(shortcutById("split-down"), true)).toBe("Command+Shift+D");
    expect(shortcutAccelerator(shortcutById("toggle-sidebar"), true)).toBe("Command+\\");
    expect(shortcutAccelerator(shortcutById("split-down"), false)).toBe("Control+Alt+Shift+D");
  });

  test("其他平台的提示文字", () => {
    expect(shortcutLabel(shortcutById("next-attention"), false)).toBe("Ctrl+Shift+J");
    expect(shortcutLabel(shortcutById("close-pane"), false)).toBe("Ctrl+Shift+W");
  });
});
