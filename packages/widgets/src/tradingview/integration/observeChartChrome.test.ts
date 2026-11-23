// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_CHART_CHROME, observeChartChrome } from "./observeChartChrome";

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function chart() {
  const container = document.createElement("div");
  const iframe = document.createElement("iframe");
  container.append(iframe);
  document.body.append(container);
  const doc = iframe.contentDocument!;
  doc.body.innerHTML =
    '<div class="layout__area--top"></div><div id="drawing-toolbar"></div><div id="overlap-manager-root"></div>';
  const top = doc.querySelector(".layout__area--top")!;
  const drawing = doc.querySelector("#drawing-toolbar")!;
  const overlap = doc.querySelector("#overlap-manager-root")!;
  vi.spyOn(container, "getBoundingClientRect").mockReturnValue({
    width: 1200,
    height: 600,
  } as DOMRect);
  vi.spyOn(top, "getBoundingClientRect").mockReturnValue({ bottom: 42 } as DOMRect);
  const drawingRect = vi
    .spyOn(drawing, "getBoundingClientRect")
    .mockReturnValue({ right: 56 } as DOMRect);
  Object.defineProperty(top, "checkVisibility", { value: () => !top.hasAttribute("hidden") });
  Object.defineProperty(drawing, "checkVisibility", {
    value: () => !drawing.hasAttribute("hidden"),
  });
  const disconnect = vi.fn();
  let resize: () => void = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe = vi.fn();
      disconnect = disconnect;
    },
  );
  return {
    container,
    iframe,
    doc,
    top,
    drawing,
    drawingRect,
    overlap,
    disconnect,
    resize: () => resize(),
  };
}

async function mutations(): Promise<void> {
  await Promise.resolve();
}

describe("observeChartChrome", () => {
  it("实测 chrome，尺寸变化重发，销毁后断开观察", () => {
    const fixture = chart();
    const onChange = vi.fn();
    const dispose = observeChartChrome(fixture.container, onChange);
    expect(onChange).toHaveBeenLastCalledWith({
      topInset: 42,
      leftInset: 56,
      hasOpenOverlay: false,
    });
    fixture.drawingRect.mockReturnValue({ right: 10 } as DOMRect);
    fixture.resize();
    expect(onChange).toHaveBeenLastCalledWith({
      topInset: 42,
      leftInset: 10,
      hasOpenOverlay: false,
    });
    fixture.drawing.setAttribute("hidden", "");
    fixture.resize();
    expect(onChange).toHaveBeenLastCalledWith({
      topInset: 42,
      leftInset: 0,
      hasOpenOverlay: false,
    });
    dispose();
    expect(fixture.disconnect).toHaveBeenCalled();
    expect(onChange).toHaveBeenLastCalledWith(DEFAULT_CHART_CHROME);
    const calls = onChange.mock.calls.length;
    fixture.iframe.dispatchEvent(new Event("load"));
    expect(onChange).toHaveBeenCalledTimes(calls);
  });

  it("迟到节点用实测替换 fallback；iframe load 重绑，不再接收旧节点变化", async () => {
    const fixture = chart();
    fixture.top.remove();
    fixture.drawing.remove();
    const onChange = vi.fn();
    const dispose = observeChartChrome(fixture.container, onChange);
    expect(onChange).toHaveBeenLastCalledWith(DEFAULT_CHART_CHROME);
    fixture.doc.body.append(fixture.top, fixture.drawing);
    await mutations();
    expect(onChange).toHaveBeenLastCalledWith({
      topInset: 42,
      leftInset: 56,
      hasOpenOverlay: false,
    });
    fixture.doc.body.replaceChildren();
    fixture.iframe.dispatchEvent(new Event("load"));
    expect(onChange).toHaveBeenLastCalledWith(DEFAULT_CHART_CHROME);
    const calls = onChange.mock.calls.length;
    fixture.drawing.setAttribute("hidden", "");
    await mutations();
    expect(onChange).toHaveBeenCalledTimes(calls);
    dispose();
  });

  it("实际可见弹层让路；常驻隐藏节点与 pointer-events none 空壳不误报", async () => {
    const fixture = chart();
    const onChange = vi.fn();
    const dispose = observeChartChrome(fixture.container, onChange);
    const popup = fixture.doc.createElement("div");
    popup.style.pointerEvents = "auto";
    vi.spyOn(popup, "getBoundingClientRect").mockReturnValue({
      width: 140,
      height: 500,
    } as DOMRect);
    const checkVisibility = vi.fn(() => !popup.hidden);
    Object.defineProperty(popup, "checkVisibility", { value: checkVisibility });
    fixture.overlap.append(popup);
    await mutations();
    expect(onChange).toHaveBeenLastCalledWith({
      topInset: 42,
      leftInset: 56,
      hasOpenOverlay: true,
    });
    popup.hidden = true;
    await mutations();
    expect(onChange).toHaveBeenLastCalledWith({
      topInset: 42,
      leftInset: 56,
      hasOpenOverlay: false,
    });
    popup.hidden = false;
    popup.style.pointerEvents = "none";
    await mutations();
    expect(onChange).toHaveBeenLastCalledWith({
      topInset: 42,
      leftInset: 56,
      hasOpenOverlay: false,
    });
    dispose();
  });

  it("隐藏图表不把已测的折叠栏占位覆盖成零", () => {
    const fixture = chart();
    fixture.drawingRect.mockReturnValue({ right: 10 } as DOMRect);
    const onChange = vi.fn();
    const dispose = observeChartChrome(fixture.container, onChange);
    vi.spyOn(fixture.container, "getBoundingClientRect").mockReturnValue({
      width: 0,
      height: 0,
    } as DOMRect);
    fixture.drawingRect.mockReturnValue({ right: 0 } as DOMRect);
    fixture.resize();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith({
      topInset: 42,
      leftInset: 10,
      hasOpenOverlay: false,
    });
    dispose();
  });
});
