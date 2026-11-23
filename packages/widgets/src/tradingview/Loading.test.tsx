// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { TradingViewLoading } from "./Loading";

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function renderLoading(): HTMLElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root?.render(<TradingViewLoading />);
  });
  const element = host.querySelector<HTMLElement>('[data-testid="chart-loading"]');
  if (element === null) throw new Error("占位卡片没渲染出来");
  return element;
}

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  host?.remove();
  root = null;
  host = null;
});

describe("TradingViewLoading", () => {
  /**
   * 铺满 + 有底色是这个占位的全部价值：曾经它被壳传的裸 fallback 顶掉，
   * 结果加载期图表格子里什么都不剩，露出比卡片更暗的 `bg-background`（一整块黑）。
   * 只断「渲染了某组件」抓不到这种复发，所以这里直接钉两条 class。
   */
  it("铺满容器且带卡片底色", () => {
    const element = renderLoading();

    expect(element.classList.contains("absolute")).toBe(true);
    expect(element.classList.contains("inset-0")).toBe(true);
    expect(element.classList.contains("bg-card")).toBe(true);
  });
});
