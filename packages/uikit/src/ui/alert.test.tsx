// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Alert, AlertDescription } from "./alert";

describe("Alert", () => {
  it("默认是 role=alert 的强制态，无关闭控件", () => {
    render(
      <Alert>
        <AlertDescription>Mandatory</AlertDescription>
      </Alert>,
    );

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("可关闭态渲染关闭按钮，并退出 role=alert——强制态与可关闭互斥", () => {
    const onDismiss = vi.fn();
    render(
      <Alert variant="banner" onDismiss={onDismiss} dismissLabel="Hide this warning">
        <AlertDescription>Dismissible</AlertDescription>
      </Alert>,
    );

    // 这条断言是 SIGLA-337 MANDATORY 分类的闸：可关闭的 alert 不许保留 role="alert"。
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Hide this warning" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
