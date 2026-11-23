// @vitest-environment jsdom
import { createElement, Fragment, type JSX } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { clampFloatingPosition, useFloatingQuickOrderDrag } from "./useFloatingQuickOrderDrag";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const TOP_INSET = 46;
const SAFE_INSETS = { top: TOP_INSET, left: 60 };

function resizeContainer(container: HTMLElement, width: number, height: number): void {
  Object.defineProperty(container, "clientWidth", { configurable: true, value: width });
  Object.defineProperty(container, "clientHeight", { configurable: true, value: height });
}

function chartContainer(width: number, height: number): HTMLElement {
  const container = document.createElement("div");
  resizeContainer(container, width, height);
  return container;
}

function stubResizeObserver(): {
  readonly notify: () => void;
  readonly observe: ReturnType<typeof vi.fn>;
  readonly disconnect: ReturnType<typeof vi.fn>;
} {
  let callback: (() => void) | undefined;
  const observe = vi.fn();
  const disconnect = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(next: () => void) {
        callback = next;
      }
      observe = observe;
      disconnect = disconnect;
    },
  );
  return {
    notify: () => {
      callback?.();
    },
    observe,
    disconnect,
  };
}

function DragHarness({
  onPositionChange,
  container,
  initialPosition = { x: 100, y: 100 },
}: {
  readonly onPositionChange: (position: { x: number; y: number }) => void;
  readonly container: HTMLElement;
  readonly initialPosition?: { x: number; y: number };
}): JSX.Element {
  const { floatingRef, position, isDragging, dragHandleProps } = useFloatingQuickOrderDrag(
    initialPosition,
    onPositionChange,
    container,
    SAFE_INSETS,
  );

  return createElement(
    Fragment,
    null,
    isDragging ? createElement("div", { "data-testid": "drag-shield" }) : null,
    createElement(
      "div",
      {
        ref: floatingRef,
        "data-testid": "floating",
        style: { transform: `translate3d(${position.x}px, ${position.y}px, 0)` },
      },
      createElement("button", { "data-testid": "handle", ...dragHandleProps }),
    ),
  );
}

describe("clampFloatingPosition", () => {
  it("画线栏折叠后只留实际占位与边距", () => {
    expect(
      clampFloatingPosition(
        { x: 0, y: 46 },
        { width: 800, height: 400 },
        { width: 394, height: 48 },
        { top: 46, left: 18 },
      ),
    ).toEqual({ x: 18, y: 46 });
  });
  it("画线栏隐藏后可贴左边距", () => {
    expect(
      clampFloatingPosition(
        { x: 0, y: 46 },
        { width: 800, height: 400 },
        { width: 394, height: 48 },
        { top: 46, left: 8 },
      ),
    ).toEqual({ x: 8, y: 46 });
  });
  it("默认位置避开左侧画线栏", () => {
    expect(
      clampFloatingPosition(
        { x: 16, y: 46 },
        { width: 1196, height: 541 },
        { width: 394, height: 48 },
        SAFE_INSETS,
      ),
    ).toEqual({ x: 60, y: 46 });
  });

  it("越过容器右 / 下边界时贴回容器内最近边缘（留 8px）", () => {
    expect(
      clampFloatingPosition(
        { x: 1800, y: 1000 },
        { width: 1196, height: 541 },
        { width: 394, height: 48 },
        SAFE_INSETS,
      ),
    ).toEqual({ x: 794, y: 485 });
  });

  it("越过容器左边界与 TradingView 顶栏时夹到左边距与顶栏下沿", () => {
    expect(
      clampFloatingPosition(
        { x: -100, y: 0 },
        { width: 1196, height: 541 },
        { width: 394, height: 48 },
        SAFE_INSETS,
      ),
    ).toEqual({ x: 60, y: TOP_INSET });
  });

  it("旧视口坐标（Left 布局下单区上的 (16,221)）在窄图表里也被夹回容器内", () => {
    expect(
      clampFloatingPosition(
        { x: 1500, y: 221 },
        { width: 900, height: 200 },
        { width: 394, height: 48 },
        SAFE_INSETS,
      ),
    ).toEqual({ x: 498, y: 144 });
  });

  it("容器比浮窗还窄 / 矮时贴左贴顶，不抛异常", () => {
    expect(
      clampFloatingPosition(
        { x: 300, y: 300 },
        { width: 200, height: 60 },
        { width: 394, height: 48 },
        SAFE_INSETS,
      ),
    ).toEqual({ x: 60, y: TOP_INSET });
  });
});

describe("useFloatingQuickOrderDrag", () => {
  it("挂载时把落在容器外的持久化位置夹回容器内并回写", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      width: 318,
      height: 46,
    } as DOMRect);
    const onPositionChange = vi.fn();

    render(
      createElement(DragHarness, {
        onPositionChange,
        container: chartContainer(800, 400),
        initialPosition: { x: 1500, y: 20 },
      }),
    );

    expect(screen.getByTestId("floating").style.transform).toBe("translate3d(474px, 46px, 0)");
    expect(onPositionChange).toHaveBeenLastCalledWith({ x: 474, y: 46 });
  });

  it("图表容器尺寸变化（切换 Order form position / 拖宽面板）时重新夹取并回写", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      width: 318,
      height: 46,
    } as DOMRect);
    const resizeObserver = stubResizeObserver();
    const container = chartContainer(1200, 600);
    const onPositionChange = vi.fn();

    const { unmount } = render(
      createElement(DragHarness, {
        onPositionChange,
        container,
        initialPosition: { x: 800, y: 300 },
      }),
    );
    expect(resizeObserver.observe).toHaveBeenCalledWith(container);
    expect(onPositionChange).not.toHaveBeenCalled();

    resizeContainer(container, 900, 600);
    act(() => {
      resizeObserver.notify();
    });

    expect(screen.getByTestId("floating").style.transform).toBe("translate3d(574px, 300px, 0)");
    expect(onPositionChange).toHaveBeenLastCalledWith({ x: 574, y: 300 });
    unmount();
    expect(resizeObserver.disconnect).toHaveBeenCalled();
  });

  it("图表 pane 被隐藏（Funding tab，容器 0×0）时不夹取、不覆盖已存位置", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      width: 318,
      height: 46,
    } as DOMRect);
    const resizeObserver = stubResizeObserver();
    const container = chartContainer(1200, 600);
    const onPositionChange = vi.fn();
    render(
      createElement(DragHarness, {
        onPositionChange,
        container,
        initialPosition: { x: 800, y: 300 },
      }),
    );

    resizeContainer(container, 0, 0);
    act(() => {
      resizeObserver.notify();
    });

    expect(screen.getByTestId("floating").style.transform).toBe("translate3d(800px, 300px, 0)");
    expect(onPositionChange).not.toHaveBeenCalled();
  });

  it("在 viewport 上持续监听 pointer 并在松手时持久化位置", () => {
    const onPositionChange = vi.fn();
    render(createElement(DragHarness, { onPositionChange, container: chartContainer(1920, 1170) }));

    fireEvent.pointerDown(screen.getByTestId("handle"), {
      button: 0,
      pointerId: 7,
      clientX: 110,
      clientY: 110,
    });
    fireEvent.pointerMove(window, {
      pointerId: 7,
      clientX: 310,
      clientY: 260,
    });
    fireEvent.pointerUp(window, { pointerId: 7 });

    const floating = screen.getByTestId("floating");
    expect(floating.style.transform).toBe("translate3d(300px, 250px, 0)");
    expect(onPositionChange).toHaveBeenLastCalledWith({ x: 300, y: 250 });
  });

  it("桌面鼠标使用 Pointer Capture，跨过 TradingView iframe 仍保持拖动", () => {
    const onPositionChange = vi.fn();
    render(createElement(DragHarness, { onPositionChange, container: chartContainer(1920, 1170) }));
    const handle = screen.getByTestId("handle");
    const setPointerCapture = vi.fn();
    const releasePointerCapture = vi.fn();
    handle.setPointerCapture = setPointerCapture;
    handle.releasePointerCapture = releasePointerCapture;

    fireEvent.pointerDown(handle, {
      button: 0,
      pointerId: 9,
      pointerType: "mouse",
      clientX: 110,
      clientY: 110,
    });
    expect(screen.getByTestId("drag-shield")).toBeDefined();
    fireEvent.pointerMove(handle, {
      pointerId: 9,
      pointerType: "mouse",
      clientX: 210,
      clientY: 190,
    });
    fireEvent.pointerUp(handle, { pointerId: 9, pointerType: "mouse" });

    const floating = screen.getByTestId("floating");
    expect(setPointerCapture).toHaveBeenCalledWith(9);
    expect(releasePointerCapture).toHaveBeenCalledWith(9);
    expect(floating.style.transform).toBe("translate3d(200px, 180px, 0)");
    expect(onPositionChange).toHaveBeenLastCalledWith({ x: 200, y: 180 });
    expect(screen.queryByTestId("drag-shield")).toBeNull();
  });

  it("拖动时顶部不越过 TradingView 顶栏下沿（容器相对坐标）", () => {
    const onPositionChange = vi.fn();
    render(createElement(DragHarness, { onPositionChange, container: chartContainer(1920, 1170) }));

    fireEvent.pointerDown(screen.getByTestId("handle"), {
      button: 0,
      pointerId: 11,
      clientX: 100,
      clientY: 100,
    });
    fireEvent.pointerMove(window, { pointerId: 11, clientX: 100, clientY: 0 });
    fireEvent.pointerUp(window, { pointerId: 11 });

    expect(onPositionChange).toHaveBeenLastCalledWith({ x: 100, y: TOP_INSET });
  });
});
