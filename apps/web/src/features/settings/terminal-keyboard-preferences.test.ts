import type { ShortcutOverride } from "@sigo/keymap";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import {
  readShortcutOverrides,
  readTerminalOptionMode,
  saveShortcutOverrides,
  saveTerminalAutoCopy,
  saveTerminalKeyboardCalibration,
  saveTerminalOptionMode,
  useTerminalAutoCopy,
  useTerminalKeyboardCalibration,
} from "./terminal-keyboard-preferences.ts";

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (X11; Linux x86_64)");
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

test("带自动复制偏好的键盘配置保留已校准的 Web 退出键", () => {
  localStorage.setItem(
    "sigo:keyboard:web:linux",
    '{"version":2,"host":"web","platform":"linux","terminalExit":"F12","autoCopy":true}',
  );

  const { result } = renderHook(useTerminalKeyboardCalibration);

  expect(result.current).toBe("F12");
});

test("未校准时可保存自动复制，之后校准不会重置开关", () => {
  expect(saveTerminalAutoCopy("web", true)).toBe("saved");
  const { result } = renderHook(() => ({
    calibration: useTerminalKeyboardCalibration(),
    autoCopy: useTerminalAutoCopy("web"),
  }));
  expect(result.current).toEqual({ calibration: "missing", autoCopy: true });

  act(() => {
    expect(saveTerminalKeyboardCalibration("F9")).toBe(true);
  });

  expect(result.current).toEqual({ calibration: "F9", autoCopy: true });
});

test("遇到未知版本时关闭自动复制并保留原始配置", () => {
  const key = "sigo:keyboard:web:linux";
  const raw = '{"version":3,"host":"web","platform":"linux","terminalExit":"F12","autoCopy":true}';
  localStorage.setItem(key, raw);

  const { result } = renderHook(() => useTerminalAutoCopy("web"));
  expect(result.current).toBe(false);
  expect(saveTerminalAutoCopy("web", true)).toBe("invalid");
  expect(localStorage.getItem(key)).toBe(raw);
});
test("从 v2 增加绑定，校准与自动复制仍可分别修改，旧编辑快照不能覆盖新绑定", () => {
  const key = "sigo:keyboard:web:linux";
  localStorage.setItem(
    key,
    '{"version":2,"host":"web","platform":"linux","terminalExit":"F12","autoCopy":true}',
  );
  const before = readShortcutOverrides("web");
  const entry: ShortcutOverride = {
    action: "toggle-sidebar",
    scope: "terminal",
    kind: "bind",
    trigger: { kind: "physical", code: "KeyY", modifiers: ["Control", "Shift"] },
  };
  expect(saveShortcutOverrides("web", before, [entry])).toBe("saved");
  expect(saveShortcutOverrides("web", before, [])).toBe("changed");
  expect(saveTerminalKeyboardCalibration("F9")).toBe(true);
  expect(saveTerminalAutoCopy("web", false)).toBe("saved");
  expect(JSON.parse(localStorage.getItem(key) ?? "null")).toEqual({
    version: 3,
    host: "web",
    platform: "linux",
    terminalExit: "F9",
    autoCopy: false,
    bindings: [entry],
  });
  expect(readShortcutOverrides("desktop")).toEqual([]);
});

test("iPad 使用独立 Web 偏好键，避免读取或覆盖 macOS 配置", () => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPad; CPU OS 18_0)");
  const desktopKey = "sigo:keyboard:web:macos";
  const raw = '{"version":2,"host":"web","platform":"macos","autoCopy":true}';
  localStorage.setItem(desktopKey, raw);
  const { result } = renderHook(() => useTerminalAutoCopy("web"));
  expect(result.current).toBe(false);
  act(() => {
    expect(saveTerminalAutoCopy("web", true)).toBe("saved");
  });
  expect(result.current).toBe(true);
  expect(JSON.parse(localStorage.getItem("sigo:keyboard:web:other") ?? "null")).toMatchObject({
    host: "web",
    platform: "other",
    autoCopy: true,
  });
  expect(localStorage.getItem(desktopKey)).toBe(raw);
});

test("Option 偏好按宿主与平台隔离，后续重绑和校准仍保留它", () => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Macintosh)");
  expect(readTerminalOptionMode("web")).toBe("native");
  expect(saveTerminalOptionMode("web", "rightAlt")).toBe("saved");
  expect(saveTerminalOptionMode("desktop", "bothAlt")).toBe("saved");
  expect(saveTerminalKeyboardCalibration("F9")).toBe(true);
  expect(
    saveShortcutOverrides("web", readShortcutOverrides("web"), [
      { action: "word-left", scope: "terminal", kind: "unbound" },
    ]),
  ).toBe("saved");
  expect(readTerminalOptionMode("web")).toBe("rightAlt");
  expect(readTerminalOptionMode("desktop")).toBe("bothAlt");
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (X11; Linux x86_64)");
  expect(readTerminalOptionMode("web")).toBe("native");
  expect(readTerminalOptionMode("desktop")).toBe("native");
});
