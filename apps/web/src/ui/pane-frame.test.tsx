import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import { PaneFrame } from "./pane-frame.tsx";

function parts() {
  const frame = document.querySelector('[data-slot="pane-frame"]');
  const head = document.querySelector('[data-slot="pane-frame-head"]');
  const content = document.querySelector('[data-slot="pane-frame-content"]');
  return { frame, head, content };
}

describe("PaneFrame", () => {
  test("焦点窗格：焦点描边、淡色标题栏，内容不暗化", () => {
    render(
      <PaneFrame focused title="claude" actions={<button type="button">Split right</button>}>
        终端内容
      </PaneFrame>,
    );
    const { frame, head, content } = parts();

    expect(frame).toHaveClass("ring-1", "ring-inset", "ring-line-pane-focus");
    expect(frame).toHaveAttribute("data-focused", "true");
    expect(head).toHaveClass("bg-fill-pane-focus");
    expect(content).toHaveClass("opacity-100");
    expect(content).not.toHaveClass("opacity-60");
    expect(screen.getByText("claude")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Split right" })).toBeInTheDocument();
  });

  test("非焦点窗格：无焦点描边，内容 opacity-60", () => {
    render(
      <PaneFrame focused={false} title="zsh">
        终端内容
      </PaneFrame>,
    );
    const { frame, head, content } = parts();

    expect(frame).not.toHaveClass("ring-line-pane-focus");
    expect(frame).toHaveClass("ring-line-hair");
    expect(head).not.toHaveClass("bg-fill-pane-focus");
    expect(content).toHaveClass("opacity-60");
    expect(content).toHaveTextContent("终端内容");
  });

  test("footer 放在内容区之后，不随非焦点暗化", () => {
    render(
      <PaneFrame focused={false} title="claude" footer={<div data-testid="footer">等你回复</div>}>
        终端内容
      </PaneFrame>,
    );
    const { frame, content } = parts();
    const footer = screen.getByTestId("footer");

    expect(frame?.lastElementChild).toBe(footer);
    expect(content).not.toContainElement(footer);
  });
});
