import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import { RequestCard } from "./request-card.tsx";

const minute = 60_000;

describe("RequestCard", () => {
  test("按键模式：等待时长按起点算，五个键带动作读屏名，不高亮任何键", () => {
    const onKey = vi.fn();
    const onTerminal = vi.fn();
    render(
      <RequestCard
        waitedSince={0}
        now={4 * minute + 10_000}
        question="把它们记为「未验证项」并推进 done 吗？"
        others={1}
        onKey={onKey}
        onTerminal={onTerminal}
      />,
    );
    const card = screen.getByRole("region", { name: "等你回复" });
    expect(card).toHaveAttribute("data-request-mode", "keys");
    expect(card).toHaveTextContent("等你回复 · 4 分钟");
    expect(card).toHaveTextContent("还有 1 个在等你");
    expect(screen.getByText("⌘J").tagName).toBe("KBD");
    expect(card).toHaveTextContent("按键直接送到终端");

    for (const [name, key] of [
      ["发送按键 1", "1"],
      ["发送按键 2", "2"],
      ["发送按键 3", "3"],
      ["发送回车", "enter"],
      ["发送 esc", "escape"],
    ] as const) {
      fireEvent.click(screen.getByRole("button", { name }));
      expect(onKey).toHaveBeenLastCalledWith(key);
    }
    expect(card.querySelector("[aria-pressed='true'], [aria-selected='true']")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "在终端中处理" }));
    expect(onTerminal).toHaveBeenCalledOnce();
  });

  test("选项模式：传了 options 就画整行选项，点选项送它的键位", () => {
    const onKey = vi.fn();
    render(
      <RequestCard
        waitedSince={0}
        now={30_000}
        question="下一步？"
        others={0}
        options={[
          { key: "1", text: "记为未验证，推进 done" },
          { key: "2", text: "先等我在 Android 上测完" },
        ]}
        onKey={onKey}
        onTerminal={vi.fn()}
      />,
    );
    const card = screen.getByRole("region", { name: "等你回复" });
    expect(card).toHaveAttribute("data-request-mode", "options");
    expect(card).toHaveTextContent("等你回复 · 刚刚");
    expect(card).not.toHaveTextContent("还有");
    expect(screen.queryByRole("button", { name: "发送回车" })).toBeNull();
    expect(screen.queryByRole("button", { name: "在终端中处理" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "2 先等我在 Android 上测完" }));
    expect(onKey).toHaveBeenCalledWith("2");
  });
});
