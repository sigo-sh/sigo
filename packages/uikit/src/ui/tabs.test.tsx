import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Tabs, TabsList, TabsTrigger } from "./tabs";

// jsdom 无布局：用原型 getter 伪造「内容 400 宽、可视 200 宽」的溢出页签栏。
const dims = { scrollWidth: 400, clientWidth: 200 };
const scrollBy = vi.fn();

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
    configurable: true,
    get: () => dims.scrollWidth,
  });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: () => dims.clientWidth,
  });
  HTMLElement.prototype.scrollBy = scrollBy as never;
});
afterEach(() => {
  vi.unstubAllGlobals();
  scrollBy.mockReset();
  dims.scrollWidth = 400;
});

function renderTradeTabs() {
  return render(
    <Tabs defaultValue="a">
      <TabsList variant="trade" extra={<span>filters</span>}>
        <TabsTrigger value="a">A</TabsTrigger>
        <TabsTrigger value="b">B</TabsTrigger>
      </TabsList>
    </Tabs>,
  );
}

describe("TabsList trade 变体溢出箭头", () => {
  it("内容溢出时出右箭头，点击按 80% 可视宽向右翻页", () => {
    renderTradeTabs();
    fireEvent.click(screen.getByRole("button", { name: "Scroll tabs right" }));
    expect(scrollBy).toHaveBeenCalledWith({ left: 160, behavior: "smooth" });
    expect(screen.queryByRole("button", { name: "Scroll tabs left" })).toBeNull();
  });

  it("滚离起点后出左箭头，向左翻页", () => {
    renderTradeTabs();
    const list = screen.getAllByRole("tablist")[0]!;
    Object.defineProperty(list, "scrollLeft", { configurable: true, value: 100 });
    act(() => {
      fireEvent.scroll(list);
    });
    fireEvent.click(screen.getByRole("button", { name: "Scroll tabs left" }));
    expect(scrollBy).toHaveBeenCalledWith({ left: -160, behavior: "smooth" });
  });

  it("放得下时不出箭头", () => {
    dims.scrollWidth = 200;
    renderTradeTabs();
    expect(screen.queryByRole("button", { name: /Scroll tabs/ })).toBeNull();
  });

  it("切到的页签只横滚页签栏自身，不调 scrollIntoView（不连带滚动窗口）", () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const rect = (left: number, right: number) =>
      ({
        left,
        right,
        top: 0,
        bottom: 20,
        width: right - left,
        height: 20,
        x: left,
        y: 0,
      }) as DOMRect;
    const original = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      if (this.dataset["slot"] === "tabs-list") return rect(0, 200);
      if (this.textContent === "B") return rect(250, 300);
      return rect(0, 50);
    };
    try {
      render(
        <Tabs defaultValue="b">
          <TabsList variant="trade">
            <TabsTrigger value="a">A</TabsTrigger>
            <TabsTrigger value="b">B</TabsTrigger>
          </TabsList>
        </Tabs>,
      );
      expect(screen.getAllByRole("tablist")[0]!.scrollLeft).toBe(100);
      expect(scrollIntoView).not.toHaveBeenCalled();
    } finally {
      HTMLElement.prototype.getBoundingClientRect = original;
    }
  });
});
