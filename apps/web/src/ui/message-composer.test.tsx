import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import { MessageComposer } from "./message-composer.tsx";

describe("MessageComposer", () => {
  test("⏎ 发送去掉首尾空白的草稿并清空；⇧⏎ 和输入法组合中的回车不发送", () => {
    const onSend = vi.fn();
    render(<MessageComposer label="给 Iris 发消息" onSend={onSend} />);
    const input = screen.getByLabelText("给 Iris 发消息");
    fireEvent.change(input, { target: { value: "  修好给我看  " } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("修好给我看");
    expect(input).toHaveValue("");
  });

  test("空白草稿点发送不发；附件和语音按钮只在传了回调时出现", () => {
    const onSend = vi.fn();
    const onAttach = vi.fn();
    const { rerender } = render(<MessageComposer label="发消息" onSend={onSend} />);
    expect(screen.queryByRole("button", { name: "添加附件" })).toBeNull();
    expect(screen.queryByRole("button", { name: "按住说话" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    expect(onSend).not.toHaveBeenCalled();

    rerender(
      <MessageComposer label="发消息" onSend={onSend} onAttach={onAttach} onVoice={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "添加附件" }));
    expect(onAttach).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "按住说话" })).toBeInTheDocument();
  });

  test("禁用时文本框和按钮都禁用，不发送", () => {
    const onSend = vi.fn();
    render(<MessageComposer label="发消息" onSend={onSend} disabled />);
    expect(screen.getByLabelText("发消息")).toBeDisabled();
    expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
  });
});
