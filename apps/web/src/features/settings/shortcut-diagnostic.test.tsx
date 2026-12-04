import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { getKeyboardLayout } from "../workbench/keyboard-layout.ts";
import { startShortcuts, useShortcut } from "../workbench/shortcuts.ts";
import { ShortcutDiagnostic } from "./shortcut-diagnostic.tsx";

test("主动试按只显示当前一次结果，失焦清空且不保存", () => {
  const stop = startShortcuts(undefined);
  const before = JSON.stringify(
    Object.keys(localStorage)
      .sort()
      .map((key) => [key, localStorage.getItem(key)]),
  );
  try {
    render(<ShortcutDiagnostic />);
    fireEvent.click(screen.getByRole("button", { name: "试按快捷键" }));
    const area = screen.getByRole("button", { name: "试按区域" });
    expect(area).toHaveFocus();
    fireEvent.keyDown(area, { key: "F", code: "KeyF", ctrlKey: true, shiftKey: true });
    expect(screen.getByRole("status")).toHaveTextContent("Search terminal");
    expect(screen.getByRole("status")).toHaveTextContent("当前不可用");
    act(() => screen.getByRole("button", { name: "关闭试按" }).focus());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    act(() => area.focus());
    fireEvent.keyDown(area, { key: "x", code: "KeyX" });
    expect(screen.getByRole("status")).toHaveTextContent("普通字符");
    expect(screen.getByRole("status")).not.toHaveTextContent("x");
    fireEvent.click(screen.getByRole("button", { name: "关闭试按" }));
    expect(screen.getByRole("button", { name: "试按快捷键" })).toHaveFocus();
    expect(
      JSON.stringify(
        Object.keys(localStorage)
          .sort()
          .map((key) => [key, localStorage.getItem(key)]),
      ),
    ).toBe(before);
  } finally {
    stop();
  }
});

test("桌面可信布局的 Command+B 只读识别侧栏动作", async () => {
  const userAgent = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Macintosh");
  const source = new EventTarget();
  Object.defineProperty(source, "getLayoutMap", {
    value: async () =>
      new Map([
        ["KeyB", "b"],
        ["BracketLeft", "["],
      ]),
  });
  Object.defineProperty(navigator, "keyboard", { value: source, configurable: true });
  const stop = startShortcuts({
    shortcuts: {
      sync: async () => {},
      result: async () => {},
      onCommand: () => () => {},
    },
  });
  try {
    render(<ShortcutDiagnostic />);
    await waitFor(() => expect(getKeyboardLayout()?.get("KeyB")).toBe("b"));
    fireEvent.click(screen.getByRole("button", { name: "试按快捷键" }));
    fireEvent.change(screen.getByLabelText("预览上下文"), { target: { value: "workbench" } });
    const area = screen.getByRole("button", { name: "试按区域" });
    area.focus();
    fireEvent.keyDown(area, { key: "b", code: "KeyB", metaKey: true });
    expect(screen.getByRole("status")).toHaveTextContent("Collapse sidebar");
    expect(screen.getByRole("status")).toHaveTextContent("当前不可用");
    fireEvent.keyDown(area, { key: "{", code: "BracketLeft", metaKey: true, shiftKey: true });
    expect(screen.getByRole("status")).toHaveTextContent("Previous tab");
    expect(screen.getByRole("status")).toHaveTextContent("当前不可用");
    fireEvent.keyDown(area, { key: "Tab", code: "Tab", ctrlKey: true });
    expect(screen.getByRole("status")).toHaveTextContent("Next tab");
  } finally {
    stop();
    Reflect.deleteProperty(navigator, "keyboard");
    userAgent.mockRestore();
  }
});

test("Web 页面查找在工作台归浏览器，在终端归可执行应用动作", () => {
  const userAgent = vi
    .spyOn(navigator, "userAgent", "get")
    .mockReturnValue("Mozilla/5.0 Macintosh Chrome/130.0");
  const stop = startShortcuts(undefined);
  const search = vi.fn();
  function Screen() {
    useShortcut("terminal-search", search);
    return <ShortcutDiagnostic />;
  }
  try {
    render(<Screen />);
    fireEvent.click(screen.getByRole("button", { name: "试按快捷键" }));
    const area = screen.getByRole("button", { name: "试按区域" });
    fireEvent.keyDown(area, { key: "f", code: "KeyF", metaKey: true });
    expect(screen.getByRole("status")).toHaveTextContent("应用：Search terminal");
    expect(screen.getByRole("status")).toHaveTextContent("当前可执行");
    fireEvent.change(screen.getByLabelText("预览上下文"), { target: { value: "workbench" } });
    act(() => area.focus());
    fireEvent.keyDown(area, { key: "f", code: "KeyF", metaKey: true });
    expect(screen.getByRole("status")).toHaveTextContent("宿主：浏览器页面查找");
    expect(search).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("预览上下文"), { target: { value: "output" } });
    act(() => area.focus());
    fireEvent.keyDown(area, { key: "f", code: "KeyF", metaKey: true });
    expect(screen.getByRole("status")).toHaveTextContent("宿主：浏览器页面查找");
    expect(search).not.toHaveBeenCalled();
  } finally {
    stop();
    userAgent.mockRestore();
  }
});

test("Chromium 拆分不可用时不推断终端输入已交给浏览器", () => {
  const userAgent = vi
    .spyOn(navigator, "userAgent", "get")
    .mockReturnValue("Mozilla/5.0 Windows Chrome/130.0");
  const stop = startShortcuts(undefined);
  try {
    render(<ShortcutDiagnostic />);
    fireEvent.click(screen.getByRole("button", { name: "试按快捷键" }));
    const area = screen.getByRole("button", { name: "试按区域" });
    const chord = { key: "O", code: "KeyO", ctrlKey: true, shiftKey: true };
    fireEvent.keyDown(area, chord);
    expect(screen.getByRole("status")).toHaveTextContent("应用：Split right");
    expect(screen.getByRole("status")).toHaveTextContent("当前不可用；未消费，后续归属未确认");
    expect(screen.getByRole("status")).not.toHaveTextContent("书签管理器");
    fireEvent.change(screen.getByLabelText("预览上下文"), { target: { value: "workbench" } });
    act(() => area.focus());
    fireEvent.keyDown(area, chord);
    expect(screen.getByRole("status")).toHaveTextContent("宿主：浏览器书签管理器");
  } finally {
    stop();
    userAgent.mockRestore();
  }
});

test("Web 输出诊断不把终端输入专用的放行规则报成程序处理", () => {
  const userAgent = vi
    .spyOn(navigator, "userAgent", "get")
    .mockReturnValue("Mozilla/5.0 Macintosh Chrome/130.0");
  const key = "sigo:keyboard:web:macos";
  const previous = localStorage.getItem(key);
  localStorage.setItem(
    key,
    JSON.stringify({
      version: 3,
      host: "web",
      platform: "macos",
      autoCopy: false,
      bindings: [
        {
          action: "terminal-search",
          scope: "terminal",
          kind: "terminal",
          triggers: [{ kind: "named", key: "F8", modifiers: ["Control", "Shift"] }],
        },
      ],
    }),
  );
  const stop = startShortcuts(undefined);
  try {
    render(<ShortcutDiagnostic />);
    fireEvent.click(screen.getByRole("button", { name: "试按快捷键" }));
    const area = screen.getByRole("button", { name: "试按区域" });
    const chord = { key: "F8", code: "F8", ctrlKey: true, shiftKey: true };
    fireEvent.keyDown(area, chord);
    expect(screen.getByRole("status")).toHaveTextContent("终端输入 · 交给终端");
    fireEvent.change(screen.getByLabelText("预览上下文"), { target: { value: "output" } });
    act(() => area.focus());
    fireEvent.keyDown(area, chord);
    expect(screen.getByRole("status")).toHaveTextContent("终端输出 · 未匹配，归属未确认");
  } finally {
    stop();
    if (previous === null) localStorage.removeItem(key);
    else localStorage.setItem(key, previous);
    userAgent.mockRestore();
  }
});
