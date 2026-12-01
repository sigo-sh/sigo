import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import {
  saveTerminalAutoCopy,
  saveTerminalKeyboardCalibration,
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
