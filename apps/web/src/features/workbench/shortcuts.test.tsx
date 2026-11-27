import { fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { startShortcuts, useShortcut, useShortcutHandled } from "./shortcuts.ts";

// jsdom 的 userAgent 不是 Apple：登记的组合是 Ctrl+Shift（带 ⇧ 的再加 Alt）。

function NextAttention({ onNext }: { onNext: () => void }) {
  useShortcut("next-attention", onNext);
  return <textarea aria-label="终端输入" />;
}

describe("统一键位层（Web）", () => {
  let stop: () => void;
  beforeEach(() => {
    stop = startShortcuts(undefined);
  });
  afterEach(() => stop());

  test("终端有焦点时，登记的组合在 capture 阶段被拦下并交给处理器", () => {
    const onNext = vi.fn();
    const { getByLabelText } = render(<NextAttention onNext={onNext} />);
    const terminal = getByLabelText("终端输入");
    const reached = vi.fn();
    terminal.addEventListener("keydown", reached);
    terminal.focus();

    const delivered = fireEvent.keyDown(terminal, {
      key: "J",
      code: "KeyJ",
      ctrlKey: true,
      shiftKey: true,
    });
    expect(delivered).toBe(false);
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(reached).not.toHaveBeenCalled();
  });

  test("没登记的按键原样到达终端", () => {
    const onNext = vi.fn();
    const { getByLabelText } = render(<NextAttention onNext={onNext} />);
    const terminal = getByLabelText("终端输入");
    const reached = vi.fn();
    terminal.addEventListener("keydown", reached);

    for (const press of [
      { key: "c", code: "KeyC", ctrlKey: true },
      { key: "j", code: "KeyJ", ctrlKey: true },
      { key: "Escape", code: "Escape" },
      { key: "b", code: "KeyB", altKey: true },
    ])
      expect(fireEvent.keyDown(terminal, press)).toBe(true);
    expect(reached).toHaveBeenCalledTimes(4);
    expect(onNext).not.toHaveBeenCalled();
  });

  test("登记了但还没接处理器的组合也被拦下，不进终端", () => {
    const { getByLabelText } = render(<NextAttention onNext={() => undefined} />);
    const terminal = getByLabelText("终端输入");
    const reached = vi.fn();
    terminal.addEventListener("keydown", reached);
    expect(
      fireEvent.keyDown(terminal, { key: "D", code: "KeyD", ctrlKey: true, shiftKey: true }),
    ).toBe(false);
    expect(reached).not.toHaveBeenCalled();
  });

  test("Web 的设置组合留给浏览器，不拦 ⌘/Ctrl+,", () => {
    const { getByLabelText } = render(<NextAttention onNext={() => undefined} />);
    const terminal = getByLabelText("终端输入");
    const reached = vi.fn();
    terminal.addEventListener("keydown", reached);
    expect(
      fireEvent.keyDown(terminal, {
        key: ",",
        code: "Comma",
        ctrlKey: true,
        shiftKey: true,
      }),
    ).toBe(true);
    expect(reached).toHaveBeenCalledTimes(1);
  });

  test("Web 的关闭窗格组合留给浏览器，关窗格和标签只走菜单与中键", () => {
    const onClose = vi.fn();
    function ClosePane() {
      useShortcut("close-pane", onClose);
      return <textarea aria-label="终端输入" />;
    }
    const { getByLabelText } = render(<ClosePane />);
    const terminal = getByLabelText("终端输入");
    expect(
      fireEvent.keyDown(terminal, { key: "W", code: "KeyW", ctrlKey: true, shiftKey: true }),
    ).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  test("组件卸载后处理器随之移除", () => {
    const onNext = vi.fn();
    const { unmount } = render(<NextAttention onNext={onNext} />);
    unmount();
    fireEvent.keyDown(document.body, { key: "J", code: "KeyJ", ctrlKey: true, shiftKey: true });
    expect(onNext).not.toHaveBeenCalled();
  });

  test("处理器挂上、卸下时，订阅方看到能不能执行（⌘K 据此列出新建终端）", () => {
    function Workspace() {
      useShortcut("new-terminal", () => undefined);
      return null;
    }
    function Palette() {
      return <p>{useShortcutHandled("new-terminal") ? "能新建" : "不能新建"}</p>;
    }
    const { getByText, rerender } = render(
      <>
        <Palette />
      </>,
    );
    expect(getByText("不能新建")).toBeTruthy();
    rerender(
      <>
        <Palette />
        <Workspace />
      </>,
    );
    expect(getByText("能新建")).toBeTruthy();
    rerender(
      <>
        <Palette />
      </>,
    );
    expect(getByText("不能新建")).toBeTruthy();
  });
});
