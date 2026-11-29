import { afterEach, describe, expect, test, vi } from "vitest";

import {
  cellHasColor,
  cellIsBlank,
  cellPixels,
  hexToRgb,
  mountForTest,
  nextFrame,
  TEST_THEME,
} from "./testing/fixture.ts";
import type { Mounted } from "./testing/fixture.ts";

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.cleanup();
  mounted = undefined;
});

describe("画面", () => {
  test("写入含颜色、宽字符、换行的字节后画在对应格子", async () => {
    mounted = await mountForTest();
    const { host, view } = mounted;
    // 第 0 行：红色 R；第 1 行：宽字符「中」占第 0、1 两格，第 2 格空；第 2 行第 0 格：默认前景 x。
    view.write(new TextEncoder().encode("\x1b[31mR\x1b[0m\r\n中\r\nx"));
    await nextFrame();

    expect(cellHasColor(host, view, 0, 0, TEST_THEME.red)).toBe(true);
    expect(cellIsBlank(host, view, 1, 0)).toBe(true);

    expect(cellIsBlank(host, view, 0, 1)).toBe(false);
    expect(cellIsBlank(host, view, 1, 1)).toBe(false);
    expect(cellIsBlank(host, view, 2, 1)).toBe(true);

    expect(cellHasColor(host, view, 0, 2, TEST_THEME.foreground)).toBe(true);
    expect(cellHasColor(host, view, 0, 2, TEST_THEME.red)).toBe(false);
    expect(cellIsBlank(host, view, 0, 3)).toBe(true);
  });

  test("换默认底色只换空格子的底，不清屏", async () => {
    mounted = await mountForTest();
    const { host, view } = mounted;
    view.write(new TextEncoder().encode("\x1b[31mR\x1b[0m\r\nx"));
    await nextFrame();
    const backgroundPixel = (col: number, row: number) => cellPixels(host, view, col, row)[0];
    expect(backgroundPixel(3, 0)).toEqual(hexToRgb(TEST_THEME.background));

    view.setSurface("#202020");
    await nextFrame();

    // 空格子的底精确等于新底色；已经写下的文字和颜色还在，说明没重建终端状态。
    expect(backgroundPixel(3, 0)).toEqual(hexToRgb("#202020"));
    expect(backgroundPixel(4, 3)).toEqual(hexToRgb("#202020"));
    expect(cellHasColor(host, view, 0, 0, TEST_THEME.red)).toBe(true);
    expect(cellHasColor(host, view, 0, 1, TEST_THEME.foreground)).toBe(true);
  });

  test("隐藏时接收输出和行列变化但不绘制，切回后同一画布显示最新输出", async () => {
    mounted = await mountForTest({ appearance: { cursorBlink: true, theme: TEST_THEME } });
    const { host, view } = mounted;
    view.write("A");
    await nextFrame();
    const canvas = host.querySelector("canvas");
    const paint = vi.spyOn(CanvasRenderingContext2D.prototype, "fillText");
    try {
      view.setVisible(false);
      view.resize(30, 6);
      view.write("\x1b[31mB");
      await nextFrame();
      expect(paint).not.toHaveBeenCalled();
      view.setVisible(true);
      await nextFrame();
      expect(host.querySelector("canvas")).toBe(canvas);
      expect(cellHasColor(host, view, 1, 0, TEST_THEME.red)).toBe(true);
    } finally {
      paint.mockRestore();
    }
  });
  test("隐藏时输出停下后在空闲时预画一帧，此后这次隐藏期间不再绘制", async () => {
    mounted = await mountForTest();
    const { host, view } = mounted;
    view.setVisible(false);
    const paint = vi.spyOn(CanvasRenderingContext2D.prototype, "fillText");
    try {
      view.write("\x1b[2J\x1b[HKEYS[]");
      await nextFrame();
      expect(paint).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(paint).toHaveBeenCalled(), { timeout: 3000 });
      paint.mockClear();
      view.write("\x1b[31mB");
      await new Promise((resolve) => setTimeout(resolve, 800));
      expect(paint).not.toHaveBeenCalled();
      view.setVisible(true);
      await nextFrame();
      expect(cellHasColor(host, view, 6, 0, TEST_THEME.red)).toBe(true);
    } finally {
      paint.mockRestore();
    }
  });

  test("隐藏时持续有输出就一直不预画", async () => {
    mounted = await mountForTest();
    const { view } = mounted;
    view.setVisible(false);
    const paint = vi.spyOn(CanvasRenderingContext2D.prototype, "fillText");
    try {
      for (let index = 0; index < 10; index += 1) {
        view.write(`line ${index}\r\n`);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(paint).not.toHaveBeenCalled();
    } finally {
      paint.mockRestore();
    }
  });
  test("不保留画布时隐藏即释放像素、也不预画，显示时重新分配并画出最新输出", async () => {
    mounted = await mountForTest();
    const { host, view } = mounted;
    const canvas = host.querySelector("canvas")!;
    const size = [canvas.width, canvas.height];
    view.setRetainCanvas(false);
    view.setVisible(false);
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
    const paint = vi.spyOn(CanvasRenderingContext2D.prototype, "fillText");
    try {
      view.write("\x1b[31mR");
      await new Promise((resolve) => setTimeout(resolve, 800));
      expect(paint).not.toHaveBeenCalled();
    } finally {
      paint.mockRestore();
    }
    view.setVisible(true);
    await nextFrame();
    expect([canvas.width, canvas.height]).toEqual(size);
    expect(cellHasColor(host, view, 0, 0, TEST_THEME.red)).toBe(true);
  });
});
