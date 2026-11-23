// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { toast } from "@sigla/uikit/ui/sonner";

import { AppToaster } from "./AppToaster";

// 可控的 matchMedia：按视口宽度解析 `(max-width: Npx)`，resize 时派发 change
let viewportWidth = 1920;
const listeners = new Set<() => void>();

function matchesMaxWidth(query: string): boolean {
  const maxWidth = Number(/max-width:\s*(\d+)px/.exec(query)?.[1] ?? Number.POSITIVE_INFINITY);
  return viewportWidth <= maxWidth;
}

window.matchMedia = (query: string) =>
  ({
    get matches() {
      return matchesMaxWidth(query);
    },
    media: query,
    onchange: null,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }) as unknown as MediaQueryList;

function resizeTo(width: number) {
  act(() => {
    viewportWidth = width;
    for (const listener of listeners) listener();
  });
}

async function renderToaster() {
  render(<AppToaster />);
  act(() => {
    toast.success("Canceled order");
  });
  await screen.findByText("Canceled order");
  const toaster = document.querySelector<HTMLElement>("[data-sonner-toaster]");
  if (!toaster) throw new Error("toaster not mounted");
  return toaster;
}

afterEach(() => {
  viewportWidth = 1920;
});

// SIGLA-1074：交易页 compact 布局（底部 Buy/Sell 栏）的宽度及以下，toast 移到左上避让底栏
describe("AppToaster 响应式落位", () => {
  it.each([1920, 1001])("%ipx 桌面布局在右下", async (width) => {
    viewportWidth = width;
    const toaster = await renderToaster();

    expect(toaster.getAttribute("data-y-position")).toBe("bottom");
    expect(toaster.getAttribute("data-x-position")).toBe("right");
  });

  it.each([1000, 740])("%ipx 交易页 compact 布局移到左上", async (width) => {
    viewportWidth = width;
    const toaster = await renderToaster();

    expect(toaster.getAttribute("data-y-position")).toBe("top");
    expect(toaster.getAttribute("data-x-position")).toBe("left");
  });

  it("跨断点 resize 时跟随切换", async () => {
    const toaster = await renderToaster();
    expect(toaster.getAttribute("data-y-position")).toBe("bottom");

    resizeTo(740);
    expect(
      document.querySelector<HTMLElement>("[data-sonner-toaster]")?.getAttribute("data-y-position"),
    ).toBe("top");
  });
});
