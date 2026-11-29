// 验收：开关打开时（新渲染器），探针画面与现有渲染器并排截图一致——ASCII、16 色、256 色、真彩色、样式、
// 光标三种形状与失焦空心框。两边吃同一份原生差分器录出的帧，截的是合成后的上屏像素，逐格比颜色。
// 两边都用 JetBrains Mono（新渲染器内置的同一份字体文件）：现有渲染器经浏览器 Canvas 2D 光栅，新渲染器经
// Rust 字体栈（swash，SIGO-184）光栅。
import { afterEach, beforeAll, describe, expect, test } from "vitest";
import { page } from "vitest/browser";

import { COLS, ROWS, compareCells, probeScreen } from "./testing/cells.ts";
import type { CellComparison } from "./testing/cells.ts";
import {
  PROBE_FONT,
  PROBE_THEME,
  mountPane,
  prerequisites,
  record,
  saveSideBySide,
  shoot,
} from "./testing/panes.ts";
import type { Pane } from "./testing/panes.ts";

let skip: string | undefined;
let frames: ArrayBuffer[] = [];
const panes: Pane[] = [];

beforeAll(async () => {
  // 探针 48 列约 480 CSS 像素：视口放宽，截图不被测试 iframe 裁掉。
  await page.viewport(1200, 800);
  skip = await prerequisites();
  if (skip) return;
  const recorded = await record([probeScreen()], COLS, ROWS);
  if (typeof recorded === "string") throw new Error(recorded);
  frames = recorded.flat();
});

afterEach(() => {
  for (const pane of panes.splice(0)) pane.cleanup();
});

async function mountBoth(cursorStyle: "block" | "bar" | "underline") {
  const appearance = {
    fontFamily: PROBE_FONT,
    fontSize: 16,
    cursorBlink: false,
    cursorStyle,
    theme: PROBE_THEME,
  };
  const canvas = await mountPane({ gpu: false, cols: COLS, rows: ROWS, appearance });
  const gpu = await mountPane({ gpu: true, cols: COLS, rows: ROWS, appearance });
  panes.push(canvas, gpu);
  for (const frame of frames) {
    canvas.push(frame);
    gpu.push(frame);
  }
  await canvas.settle();
  await gpu.settle();
  return { canvas, gpu };
}

const BROWSER = navigator.userAgent.includes("Chrome") ? "chromium" : "webkit";

function report(name: string, result: CellComparison) {
  console.log(
    `[render] ${BROWSER} ${name}：最大底色差 ${result.worstGround.toFixed(0)}，最大墨色差 ${result.worstInk.toFixed(0)}，最大整格平均色差 ${result.worstMean.toFixed(1)}`,
  );
}

function canvasOf(pane: Pane): HTMLCanvasElement {
  const element = pane.host.querySelector("canvas");
  if (!element) throw new Error("视图里没有画布");
  return element;
}

describe("新渲染器与现有渲染器并排一致", () => {
  test("失焦：文字、16/256/真彩色、样式与空心光标逐格一致", async (context) => {
    if (skip) return context.skip(skip);
    const { canvas, gpu } = await mountBoth("block");
    const left = await shoot(canvasOf(canvas));
    const right = await shoot(canvasOf(gpu));
    await saveSideBySide(`side-by-side-unfocused-${BROWSER}`, left, right);
    const result = compareCells(left, right);
    report("失焦", result);
    expect(result.offenders).toEqual([]);
  });

  for (const style of ["block", "bar", "underline"] as const) {
    test(`聚焦：${style} 光标与格子内容一致`, async (context) => {
      if (skip) return context.skip(skip);
      const { canvas, gpu } = await mountBoth(style);
      canvas.view.focus();
      await canvas.settle();
      const left = await shoot(canvasOf(canvas));
      gpu.view.focus();
      await gpu.settle();
      const right = await shoot(canvasOf(gpu));
      await saveSideBySide(`side-by-side-${style}-${BROWSER}`, left, right);
      const result = compareCells(left, right);
      report(style, result);
      expect(result.offenders).toEqual([]);
    });
  }
});
