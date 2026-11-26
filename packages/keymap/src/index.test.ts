import { describe, expect, test } from "vitest";

import {
  isShortcutId,
  matchShortcut,
  SHORTCUTS,
  shortcutAccelerator,
  shortcutById,
  shortcutLabel,
  type KeyPress,
} from "./index.ts";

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

  test("键位表按路线文档：⌘K ⌘J ⌘T ⌘D ⇧⌘D ⌘W ⌘\\ ⌘, ⇧⌘T", () => {
    expect(SHORTCUTS.map((shortcut) => [shortcut.id, shortcutLabel(shortcut, true)])).toEqual([
      ["settings", "⌘,"],
      ["command-palette", "⌘K"],
      ["toggle-sidebar", "⌘\\"],
      ["next-attention", "⌘J"],
      ["new-terminal", "⌘T"],
      ["split-right", "⌘D"],
      ["split-down", "⇧⌘D"],
      ["close-pane", "⌘W"],
      ["reclaim-control", "⇧⌘T"],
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
    expect(shortcutLabel(shortcutById("reclaim-control"), false)).toBe("Ctrl+Alt+Shift+T");
  });
});
