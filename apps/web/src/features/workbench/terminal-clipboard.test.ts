import { describe, expect, it } from "vitest";

import { MAX_TERMINAL_CLIPBOARD_TEXT, terminalClipboardWrite } from "./terminal-clipboard.ts";

// 程序经 OSC 52 写剪贴板（SIGO-193）：只在用户正看着并聚焦这个终端时写，限长；读取从不放行（Host 不应答）。
const focused = { paneFocused: true, windowFocused: true, visible: true };

describe("终端写剪贴板的放行规则", () => {
  it("窗格聚焦、窗口在前台且可见时放行", () => {
    expect(terminalClipboardWrite("hello", focused)).toBe("hello");
  });

  it("窗格没聚焦、窗口在后台或窗格隐藏时都不写", () => {
    expect(terminalClipboardWrite("x", { ...focused, paneFocused: false })).toBeUndefined();
    expect(terminalClipboardWrite("x", { ...focused, windowFocused: false })).toBeUndefined();
    expect(terminalClipboardWrite("x", { ...focused, visible: false })).toBeUndefined();
  });

  it("空内容与超长内容不写（不截断成半截）", () => {
    expect(terminalClipboardWrite("", focused)).toBeUndefined();
    expect(MAX_TERMINAL_CLIPBOARD_TEXT).toBe(1_000_000);
    expect(terminalClipboardWrite("a".repeat(1_000_001), focused)).toBeUndefined();
    expect(terminalClipboardWrite("a".repeat(1_000_000), focused)).toHaveLength(1_000_000);
  });
});
