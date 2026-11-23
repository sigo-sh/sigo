// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./dialog";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "./sheet";
import { toast, Toaster } from "./sonner";

// SIGLA-1072：modal 打开时 Radix 给 body 挂 `pointer-events: none`，toaster 在弹窗 portal 之外，
// 须自行恢复指针事件；点 toast 也不能被当成「点弹窗外部」把弹窗关掉。
// Radix DismissableLayer 在 mount 后下一拍才挂 document pointerdown 监听
async function waitForDismissableLayer() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
}

// Radix 对主键外部点击延到 click 才判 outside（deferPointerDownOutside），须 pointerdown + click 成对
function pressOutside(target: Element) {
  fireEvent.pointerDown(target, { button: 0 });
  fireEvent.click(target);
}

async function showToastOver(modal: React.ReactNode) {
  render(
    <>
      <Toaster />
      {modal}
    </>,
  );
  act(() => {
    toast.error("Order must have minimum value of $10.");
  });
  return screen.findByRole("button", { name: "Close toast" });
}

describe("toast over modal", () => {
  beforeAll(() => {
    // sonner 在 toast 上 pointerdown 时调 setPointerCapture（滑动关闭），jsdom 未实现
    Element.prototype.setPointerCapture ??= () => undefined;
  });

  it("Dialog 打开时 toaster 显式恢复 pointer-events，点 toast 关闭键不关弹窗", async () => {
    const onOpenChange = vi.fn();
    const closeToast = await showToastOver(
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent draggable={false}>
          <DialogTitle>Confirm</DialogTitle>
          <DialogDescription>order</DialogDescription>
        </DialogContent>
      </Dialog>,
    );

    const toaster = closeToast.closest("[data-sonner-toaster]");
    expect(toaster).not.toBeNull();
    expect(getComputedStyle(toaster as Element).pointerEvents).toBe("auto");

    await waitForDismissableLayer();
    pressOutside(closeToast);

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByText("Order must have minimum value of $10.")).toBeNull();
    });
  });

  it("Sheet 同样不把点 toast 当成外部点击", async () => {
    const onOpenChange = vi.fn();
    const closeToast = await showToastOver(
      <Sheet open onOpenChange={onOpenChange}>
        <SheetContent>
          <SheetTitle>Panel</SheetTitle>
          <SheetDescription>panel</SheetDescription>
        </SheetContent>
      </Sheet>,
    );

    await waitForDismissableLayer();
    pressOutside(closeToast);

    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("点弹窗外的普通区域仍按原语义关闭", async () => {
    const onOpenChange = vi.fn();
    render(
      <>
        <button type="button">outside</button>
        <Dialog open onOpenChange={onOpenChange}>
          <DialogContent draggable={false}>
            <DialogTitle>Confirm</DialogTitle>
            <DialogDescription>order</DialogDescription>
          </DialogContent>
        </Dialog>
      </>,
    );

    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    await waitForDismissableLayer();
    pressOutside(screen.getByText("outside"));

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
