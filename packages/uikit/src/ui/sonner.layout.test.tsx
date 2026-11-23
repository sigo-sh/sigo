// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { toast, Toaster } from "./sonner";

// SIGLA-1074：Toaster 容器几何契约。jsdom 无布局，断言 sonner 据以定位的属性与 CSS 变量；
// 真实 rect 由 order-reject-flow E2E 与 testnet 实测兜底。
async function showThreeToasts(props: { position?: "top-left" } = {}) {
  const { container } = render(<Toaster {...props} />);
  act(() => {
    toast.success("Canceled order");
    toast.success("Canceled order 2");
    toast.success("Canceled order 3");
  });
  await screen.findByText("Canceled order 3");
  const toaster = container.ownerDocument.querySelector<HTMLElement>("[data-sonner-toaster]");
  if (!toaster) throw new Error("toaster not mounted");
  return toaster;
}

describe("Toaster 容器几何", () => {
  it("多条并存时整列展开，不折叠堆叠", async () => {
    const toaster = await showThreeToasts();
    const toasts = toaster.querySelectorAll("[data-sonner-toast]");

    expect(toasts).toHaveLength(3);
    for (const item of toasts) {
      expect(item.getAttribute("data-expanded")).toBe("true");
    }
  });

  it("桌面默认右下，右边距 18、底边距 12", async () => {
    const toaster = await showThreeToasts();

    expect(toaster.getAttribute("data-y-position")).toBe("bottom");
    expect(toaster.getAttribute("data-x-position")).toBe("right");
    expect(toaster.style.getPropertyValue("--offset-right")).toBe("18px");
    expect(toaster.style.getPropertyValue("--offset-bottom")).toBe("12px");
    expect(toaster.style.getPropertyValue("--width")).toBe("308px");
  });

  it("壳切到 top-left 时贴 x=18 / y=12（含 sonner ≤600px 全宽模式）", async () => {
    const toaster = await showThreeToasts({ position: "top-left" });

    expect(toaster.getAttribute("data-y-position")).toBe("top");
    expect(toaster.getAttribute("data-x-position")).toBe("left");
    expect(toaster.style.getPropertyValue("--offset-top")).toBe("12px");
    expect(toaster.style.getPropertyValue("--offset-left")).toBe("18px");
    expect(toaster.style.getPropertyValue("--mobile-offset-top")).toBe("12px");
    expect(toaster.style.getPropertyValue("--mobile-offset-left")).toBe("18px");
  });
});
