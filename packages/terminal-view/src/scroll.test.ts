import { afterEach, describe, expect, test } from "vitest";
import { userEvent } from "vitest/browser";

import type { TerminalScroll } from "./index.ts";
import { cellPixels, mountForTest, nextFrame } from "./testing/fixture.ts";
import type { Mounted } from "./testing/fixture.ts";

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.cleanup();
  mounted = undefined;
});

/** 30 行编号输出写进 5 行终端：25 行进入回看历史。 */
function fillHistory(mounted: Mounted) {
  const lines = Array.from({ length: 30 }, (_, index) => `L${String(index).padStart(2, "0")}`);
  mounted.view.write(lines.join("\r\n"));
}

function wheel(mounted: Mounted, lines: number) {
  const canvas = mounted.host.querySelector("canvas");
  if (!canvas) throw new Error("视图里没有 canvas");
  const event = new WheelEvent("wheel", {
    deltaY: lines * mounted.view.cellSize.height,
    deltaMode: WheelEvent.DOM_DELTA_PIXEL,
    bubbles: true,
    cancelable: true,
  });
  canvas.dispatchEvent(event);
  return event;
}

function rowSignature(mounted: Mounted, row: number) {
  return JSON.stringify([1, 2].map((col) => cellPixels(mounted.host, mounted.view, col, row)));
}

describe("滚动历史", () => {
  test("外部滚动区域接管历史滚轮，新增历史仍通知宿主更新滚动范围", async () => {
    mounted = await mountForTest({ externalScroll: true });
    const scrolls: TerminalScroll[] = [];
    mounted.view.on("scroll", (scroll) => scrolls.push(scroll));
    fillHistory(mounted);
    expect(scrolls.at(-1)).toEqual({ offset: 0, scrollbackLength: 25 });
    const event = wheel(mounted, -3);
    expect(event.defaultPrevented).toBe(false);
    expect(mounted.view.getScroll().offset).toBe(0);
    mounted.view.scrollTo(3);
    expect(mounted.view.getScroll().offset).toBe(3);
  });

  test("外部滚动不吞全屏程序滚轮，Shift 明确留给本地平移", async () => {
    mounted = await mountForTest({ externalScroll: true });
    mounted.view.write("\x1b[?1049h");
    expect(mounted.view.alternateScreen).toBe(true);
    expect(wheel(mounted, -2).defaultPrevented).toBe(true);
    const canvas = mounted.host.querySelector("canvas");
    if (!canvas) throw new Error("视图里没有 canvas");
    const local = new WheelEvent("wheel", {
      deltaY: -100,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    canvas.dispatchEvent(local);
    expect(local.defaultPrevented).toBe(false);
    expect(mounted.inputs).toEqual([{ kind: "wheel", data: "\x1b[A\x1b[A" }]);
  });

  test("滚轮向上回看：视口离底部的行数增加，画面换成更早的行，并发出滚动事件", async () => {
    mounted = await mountForTest();
    fillHistory(mounted);
    await nextFrame();
    expect(mounted.view.getScroll()).toEqual({ offset: 0, scrollbackLength: 25 });
    const scrolls: TerminalScroll[] = [];
    mounted.view.on("scroll", (scroll) => scrolls.push(scroll));
    const bottomRow = rowSignature(mounted, 0);

    const event = wheel(mounted, -3);
    await nextFrame();

    expect(event.defaultPrevented).toBe(true);
    expect(mounted.view.getScroll()).toEqual({ offset: 3, scrollbackLength: 25 });
    expect(scrolls).toEqual([{ offset: 3, scrollbackLength: 25 }]);
    expect(rowSignature(mounted, 0)).not.toBe(bottomRow);

    wheel(mounted, 3);
    await nextFrame();
    expect(mounted.view.getScroll().offset).toBe(0);
    expect(rowSignature(mounted, 0)).toBe(bottomRow);
  });

  test("浏览器真实滚轮事件同样回看历史", async () => {
    mounted = await mountForTest();
    fillHistory(mounted);
    const canvas = mounted.host.querySelector("canvas");
    if (!canvas) throw new Error("视图里没有 canvas");
    await userEvent.wheel(canvas, { delta: { y: -mounted.view.cellSize.height * 4 } });
    await expect.poll(() => mounted?.view.getScroll().offset).toBeGreaterThan(0);
  });

  test("不足一行的滚轮增量累积起来再滚", async () => {
    mounted = await mountForTest();
    fillHistory(mounted);
    wheel(mounted, -0.5);
    expect(mounted.view.getScroll().offset).toBe(0);
    wheel(mounted, -0.5);
    expect(mounted.view.getScroll().offset).toBe(1);
  });

  test("滚动位置可设，超出范围时夹到历史两端", async () => {
    mounted = await mountForTest();
    fillHistory(mounted);
    const scrolls: number[] = [];
    mounted.view.on("scroll", ({ offset }) => scrolls.push(offset));

    mounted.view.scrollTo(10);
    expect(mounted.view.getScroll().offset).toBe(10);
    mounted.view.scrollTo(999);
    expect(mounted.view.getScroll().offset).toBe(25);
    mounted.view.scrollTo(-4);
    expect(mounted.view.getScroll().offset).toBe(0);
    mounted.view.scrollTo(0);
    expect(scrolls).toEqual([10, 25, 0]);
  });

  test("回看时新输出不把视口拉回底部", async () => {
    mounted = await mountForTest();
    fillHistory(mounted);
    mounted.view.scrollTo(5);
    mounted.view.write("\r\nnew1\r\nnew2");
    expect(mounted.view.getScroll()).toEqual({ offset: 7, scrollbackLength: 27 });
  });

  test("全屏程序里滚轮换成方向键送给程序，不动视口；输入标为 wheel，与按键区分", async () => {
    mounted = await mountForTest();
    fillHistory(mounted);
    mounted.view.write("\x1b[?1049h");
    wheel(mounted, -2);
    wheel(mounted, 1);
    expect(mounted.inputs).toEqual([
      { kind: "wheel", data: "\x1b[A\x1b[A" },
      { kind: "wheel", data: "\x1b[B" },
    ]);
    expect(mounted.view.getScroll().offset).toBe(0);
  });
});
