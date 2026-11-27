import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import { PaneCard } from "./pane-card.tsx";

function parts() {
  const card = document.querySelector('[data-slot="pane-card"]');
  const head = document.querySelector('[data-slot="pane-card-head"]');
  const content = document.querySelector('[data-slot="pane-card-content"]');
  return { card, head, content };
}

describe("PaneCard", () => {
  test("焦点卡片：surface-card 表面加 elevation-lift，圆角 10，头部不加底色", () => {
    render(
      <PaneCard
        status="active"
        focused
        title="SIGO-13 收尾"
        meta="claude · sigo-13"
        actions={<button type="button">窗格菜单</button>}
      >
        终端内容
      </PaneCard>,
    );
    const { card, head, content } = parts();

    expect(card).toHaveClass("bg-surface-card", "shadow-lift", "rounded-container", "z-1");
    expect(card).not.toHaveClass("ring-1");
    expect(card).toHaveAttribute("data-focused", "true");
    expect(head?.className).not.toMatch(/\bbg-/);
    expect(content?.className).not.toMatch(/opacity/);
    expect(screen.getByRole("region", { name: "SIGO-13 收尾 终端" })).toBe(card);
    expect(screen.getByRole("button", { name: /SIGO-13 收尾/, pressed: true })).toBeInTheDocument();
    expect(screen.getByText("claude · sigo-13")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "窗格菜单" })).toBeInTheDocument();
  });

  test("非焦点卡片：surface-card-dim 加 elevation-rest，内容不降不透明度", () => {
    render(
      <PaneCard status="idle" focused={false} title="zsh">
        终端内容
      </PaneCard>,
    );
    const { card, content } = parts();

    expect(card).toHaveClass("bg-surface-card-dim", "shadow-rest");
    expect(card).not.toHaveClass("bg-surface-card", "shadow-lift");
    expect(content?.className).not.toMatch(/opacity/);
    expect(content).toHaveTextContent("终端内容");
    expect(screen.getByRole("button", { name: "zsh", pressed: false })).toBeInTheDocument();
  });

  test("等你处理：焦点和非焦点卡片都加 status-attention-ring 描边", () => {
    const { rerender } = render(
      <PaneCard status="attention" focused title="claude">
        x
      </PaneCard>,
    );
    expect(parts().card).toHaveClass("ring-1", "ring-status-attention-ring", "shadow-lift");
    rerender(
      <PaneCard status="attention" focused={false} title="claude">
        x
      </PaneCard>,
    );
    expect(parts().card).toHaveClass("ring-1", "ring-status-attention-ring", "shadow-rest");
  });

  test("进程已退出与电脑失联：标题变 fg-muted，aria-label 写明", () => {
    const { rerender } = render(
      <PaneCard status="exited" focused={false} title="build">
        x
      </PaneCard>,
    );
    expect(screen.getByRole("region", { name: "build 终端，进程已退出" })).toBeInTheDocument();
    expect(document.querySelector('[data-slot="pane-exited"]')).toBeInTheDocument();
    expect(document.querySelector('[data-slot="pane-title"]')).toHaveClass("text-fg-muted");
    expect(parts().card).not.toHaveClass("ring-1");

    rerender(
      <PaneCard status="idle" focused={false} offline title="zsh" meta="vps-tokyo">
        x
      </PaneCard>,
    );
    expect(screen.getByRole("region", { name: "zsh 终端，电脑失联" })).toBeInTheDocument();
    expect(document.querySelector('[data-slot="pane-lost"]')).toBeInTheDocument();
    expect(document.querySelector('[data-slot="pane-title"]')).toHaveClass("text-fg-muted");
  });

  test("单窗格铺满：不做卡片，没有圆角、阴影和描边", () => {
    render(
      <PaneCard status="attention" focused solo title="claude">
        x
      </PaneCard>,
    );
    const { card } = parts();
    expect(card).toHaveClass("bg-surface-card");
    expect(card).not.toHaveClass("rounded-container", "shadow-lift", "ring-1");
  });

  test("提示条在头部之下、底部条在主体之后", () => {
    render(
      <PaneCard
        status="attention"
        focused={false}
        title="claude"
        notice={<div data-testid="notice">提示</div>}
        footer={<div data-testid="footer">等你回复</div>}
      >
        终端内容
      </PaneCard>,
    );
    const { card, head, content } = parts();
    expect(head?.nextElementSibling).toBe(screen.getByTestId("notice"));
    expect(card?.lastElementChild).toBe(screen.getByTestId("footer"));
    expect(content).not.toContainElement(screen.getByTestId("footer"));
  });
});

describe("PaneCard 终端 | 对话切换", () => {
  test("不传 view 时不画分段切换", () => {
    render(
      <PaneCard status="idle" focused={false} title="zsh">
        x
      </PaneCard>,
    );
    expect(screen.queryByRole("group", { name: "视图" })).toBeNull();
  });

  test("chatAvailable=false：「对话」置灰并写原因，主体留在终端", () => {
    const onView = vi.fn();
    render(
      <PaneCard
        status="idle"
        focused
        title="zsh"
        view="chat"
        chatAvailable={false}
        onView={onView}
        chat={<p>对话主体</p>}
        menu={<button type="button">窗格菜单</button>}
      >
        终端内容
      </PaneCard>,
    );
    const group = screen.getByRole("group", { name: "视图" });
    expect(group).toHaveAttribute("title", "普通终端没有对话记录");
    const chat = screen.getByRole("button", { name: "对话" });
    expect(chat).toBeDisabled();
    expect(chat).toHaveAccessibleDescription("普通终端没有对话记录");
    expect(screen.getByRole("button", { name: "终端", pressed: true })).toBeInTheDocument();
    expect(screen.getByText("终端内容")).toBeInTheDocument();
    expect(screen.queryByText("对话主体")).toBeNull();
    fireEvent.click(chat);
    expect(onView).not.toHaveBeenCalled();
    // 窗格菜单排在分段切换之后（头部最右）。
    expect(
      group.compareDocumentPosition(screen.getByRole("button", { name: "窗格菜单" })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  test("chatAvailable=true：点「对话」回调 onView，view=chat 时主体换成对话、外壳不变", () => {
    const onView = vi.fn();
    const { rerender } = render(
      <PaneCard
        status="attention"
        focused
        title="claude"
        view="terminal"
        chatAvailable
        chatUnavailableReason="不该出现"
        onView={onView}
        chat={<p>对话主体</p>}
      >
        终端内容
      </PaneCard>,
    );
    expect(screen.getByRole("group", { name: "视图" })).not.toHaveAttribute("title");
    fireEvent.click(screen.getByRole("button", { name: "对话" }));
    expect(onView).toHaveBeenCalledWith("chat");

    rerender(
      <PaneCard
        status="attention"
        focused
        title="claude"
        view="chat"
        chatAvailable
        onView={onView}
        chat={<p>对话主体</p>}
      >
        终端内容
      </PaneCard>,
    );
    expect(screen.getByRole("button", { name: "对话", pressed: true })).toBeEnabled();
    expect(screen.getByText("对话主体")).toBeInTheDocument();
    expect(screen.queryByText("终端内容")).toBeNull();
    expect(parts().card).toHaveClass("ring-status-attention-ring", "rounded-container");
    expect(screen.getByRole("region", { name: "claude 终端" })).toBe(parts().card);

    fireEvent.click(screen.getByRole("button", { name: "终端" }));
    expect(onView).toHaveBeenLastCalledWith("terminal");
  });
});
