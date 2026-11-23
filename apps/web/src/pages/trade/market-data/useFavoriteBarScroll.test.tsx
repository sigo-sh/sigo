// @vitest-environment jsdom
import { useRef } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useFavoriteBarScroll } from "./useFavoriteBarScroll";

let width = 300;
let total = 800;
const observers: {
  callback: ResizeObserverCallback;
  observed: Element[];
  disconnect: ReturnType<typeof vi.fn<() => void>>;
}[] = [];

function Harness({ contentKey = "a" }: { readonly contentKey?: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const { canScrollLeft, canScrollRight, scrollByStep } = useFavoriteBarScroll(ref, contentKey);
  return (
    <>
      <div key={contentKey} ref={ref} data-testid="band">
        <div data-testid="content">收藏</div>
      </div>
      <output>{`${canScrollLeft}/${canScrollRight}`}</output>
      <button onClick={() => scrollByStep("left")}>左</button>
      <button onClick={() => scrollByStep("right")}>右</button>
    </>
  );
}

function wheel(element: Element, deltaX: number, deltaY: number, shiftKey = false): WheelEvent {
  const event = new WheelEvent("wheel", {
    deltaX,
    deltaY,
    shiftKey,
    bubbles: true,
    cancelable: true,
  });
  fireEvent(element, event);
  return event;
}

describe("收藏栏 DOM 滚动", () => {
  beforeEach(() => {
    width = 300;
    total = 800;
    observers.length = 0;
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(() => total);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        private readonly record: (typeof observers)[number];
        constructor(callback: ResizeObserverCallback) {
          this.record = { callback, observed: [], disconnect: vi.fn() };
          observers.push(this.record);
        }
        observe(element: Element) {
          this.record.observed.push(element);
        }
        disconnect() {
          this.record.disconnect();
        }
      },
    );
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("初始、scroll 与内容 resize 同步端点，保留 1px 容差", async () => {
    render(<Harness />);
    await waitFor(() => expect(screen.getByText("false/true")).toBeTruthy());
    const band = screen.getByTestId("band");
    expect(observers[0]?.observed).toEqual([band, screen.getByTestId("content")]);
    band.scrollLeft = 499.5;
    fireEvent.scroll(band);
    expect(screen.getByText("true/false")).toBeTruthy();
    band.scrollLeft = 0.5;
    fireEvent.scroll(band);
    expect(screen.getByText("false/true")).toBeTruthy();

    total = 300.5;
    act(() => observers[0]?.callback([], new ResizeObserver(vi.fn())));
    await waitFor(() => expect(screen.getByText("false/false")).toBeTruthy());
  });

  it("纵轮、水平轮和 Shift 只取一个轴；端点与无溢出不吞页面滚轮", async () => {
    render(<Harness />);
    await waitFor(() => expect(screen.getByText("false/true")).toBeTruthy());
    const band = screen.getByTestId("band");
    expect(wheel(band, 0, -120).defaultPrevented).toBe(false);
    expect(wheel(band, 0, 120).defaultPrevented).toBe(true);
    expect(band.scrollLeft).toBe(120);
    wheel(band, 180, 20);
    expect(band.scrollLeft).toBe(300);
    wheel(band, 0, 50, true);
    expect(band.scrollLeft).toBe(350);
    expect(wheel(band, 0, 0).defaultPrevented).toBe(false);
    band.scrollLeft = 499.5;
    expect(wheel(band, 0, 120).defaultPrevented).toBe(false);
    expect(wheel(band, 0, -50).defaultPrevented).toBe(true);
    expect(band.scrollLeft).toBe(449.5);
    total = width;
    expect(wheel(band, 0, 120).defaultPrevented).toBe(false);
  });

  it("有溢出时仍释放 Ctrl/Meta 浏览器缩放手势", async () => {
    render(<Harness />);
    await waitFor(() => expect(screen.getByText("false/true")).toBeTruthy());
    const band = screen.getByTestId("band");
    for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
      const event = new WheelEvent("wheel", {
        deltaY: 100,
        cancelable: true,
        bubbles: true,
        ...modifier,
      });
      fireEvent(band, event);
      expect(event.defaultPrevented).toBe(false);
      expect(band.scrollLeft).toBe(0);
    }
  });

  it("不可取消的 wheel 不叠加原生滚动", async () => {
    render(<Harness />);
    await waitFor(() => expect(screen.getByText("false/true")).toBeTruthy());
    const band = screen.getByTestId("band");
    const event = new WheelEvent("wheel", { deltaY: 100, cancelable: false, bubbles: true });
    fireEvent(band, event);
    expect(event.defaultPrevented).toBe(false);
    expect(band.scrollLeft).toBe(0);
  });

  it("内容 key 换节点重新订阅，卸载移除 observer 与 wheel", async () => {
    const { rerender, unmount } = render(<Harness />);
    await waitFor(() => expect(screen.getByText("false/true")).toBeTruthy());
    const oldBand = screen.getByTestId("band");
    rerender(<Harness contentKey="b" />);
    const nextBand = screen.getByTestId("band");
    expect(nextBand).not.toBe(oldBand);
    expect(observers[0]?.disconnect).toHaveBeenCalledOnce();
    expect(wheel(oldBand, 0, 100).defaultPrevented).toBe(false);
    expect(wheel(nextBand, 0, 100).defaultPrevented).toBe(true);
    unmount();
    expect(observers[1]?.disconnect).toHaveBeenCalledOnce();
    expect(wheel(nextBand, 0, 100).defaultPrevented).toBe(false);
  });
});
