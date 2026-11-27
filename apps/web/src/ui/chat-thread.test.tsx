import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import { ChatThread, type ChatEntry } from "./chat-thread.tsx";

const ENTRIES: readonly ChatEntry[] = [
  { kind: "separator", id: "s", label: "新对话", time: "10:12" },
  { kind: "user", id: "u", text: "把 SIGO-13 收尾" },
  { kind: "agent", id: "a", spans: ["已合入 ", { code: "5a993123" }, "。"] },
  {
    kind: "tools",
    id: "t",
    tools: [
      {
        id: "c",
        kind: "command",
        label: "pnpm check",
        summary: "412 passed",
        done: true,
        detail: "lint ✓",
      },
      { id: "k", kind: "thinking", label: "思考 · 12 秒" },
    ],
  },
  {
    kind: "checklist",
    id: "l",
    title: "子票：",
    items: [{ id: "SIGO-19", label: "mobile forms" }],
  },
];

function renderThread(overrides: Partial<Parameters<typeof ChatThread>[0]> = {}) {
  const handlers = { onSend: vi.fn(), onKey: vi.fn(), onTerminal: vi.fn() };
  render(<ChatThread entries={ENTRIES} {...handlers} {...overrides} />);
  return handlers;
}

describe("ChatThread", () => {
  test("画消息、分隔线、行内代码、工具调用行和清单；不 bare 时自带 surface-card", () => {
    renderThread();
    const root = document.querySelector('[data-slot="chat-thread"]');
    expect(root).toHaveClass("bg-surface-card");
    expect(screen.getByRole("separator", { name: "新对话" })).toHaveTextContent("新对话 · 10:12");
    expect(screen.getByText("把 SIGO-13 收尾")).toHaveClass("bg-fill-segment");
    expect(screen.getByText("5a993123").tagName).toBe("CODE");
    expect(screen.getByRole("listitem")).toHaveTextContent("SIGO-19mobile forms");
    expect(screen.queryByRole("region", { name: "等你回复" })).toBeNull();
  });

  test("bare 时透明跟随卡片表面", () => {
    renderThread({ bare: true });
    expect(document.querySelector('[data-slot="chat-thread"]')).not.toHaveClass("bg-surface-card");
  });

  test("工具调用行默认折叠，点开 aria-expanded 变真并露出原文", () => {
    renderThread();
    const row = screen.getByRole("button", { name: /pnpm check/ });
    expect(row).toHaveAttribute("aria-expanded", "false");
    expect(row).toHaveAccessibleName(/已完成/);
    expect(screen.queryByText("lint ✓")).toBeNull();
    fireEvent.click(row);
    expect(row).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("lint ✓")).toBeInTheDocument();
  });

  test("请求卡片固定在输入框上方，键和「在终端中处理」走回调", () => {
    const { onKey, onTerminal } = renderThread({
      request: { waitedSince: 0, now: 4 * 60_000, question: "推进 done 吗？", others: 0 },
    });
    const card = screen.getByRole("region", { name: "等你回复" });
    const input = screen.getByRole("textbox", { name: "给 claude 发消息" });
    expect(card.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "发送 esc" }));
    expect(onKey).toHaveBeenCalledWith("escape");
    fireEvent.click(screen.getByRole("button", { name: "在终端中处理" }));
    expect(onTerminal).toHaveBeenCalledOnce();
  });

  test("⏎ 发送去掉首尾空白并清空；⇧⏎ 和输入法组合中的回车不发送；空白不发送", () => {
    const { onSend } = renderThread();
    const input = screen.getByRole("textbox", { name: "给 claude 发消息" });
    expect(input).toHaveAttribute("placeholder", "给 claude 发消息，发送即接管");

    fireEvent.change(input, { target: { value: "  跑一下 check  " } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(onSend).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSend).toHaveBeenCalledExactlyOnceWith("跑一下 check");
    expect(input).toHaveValue("");

    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    expect(onSend).toHaveBeenCalledOnce();

    fireEvent.change(input, { target: { value: "再来" } });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    expect(onSend).toHaveBeenLastCalledWith("再来");
  });
});
