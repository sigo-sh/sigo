// 验收：开关打开时（新渲染器），探针画面与现有渲染器并排截图一致——ASCII、16 色、256 色、真彩色、样式、
// 光标三种形状与失焦空心框。两边吃同一份原生差分器录出的帧，截的是合成后的上屏像素，逐格比颜色。
import { afterEach, beforeAll, describe, expect, test } from "vitest";
import { page } from "vitest/browser";

import { mountPane, prerequisites, record, saveSideBySide, shoot } from "./testing/panes.ts";
import type { Pane, Pixels } from "./testing/panes.ts";

const COLS = 48;
const ROWS = 12;
const ESC = "\x1b[";

function probeScreen(): string {
  const lines: string[] = [];
  lines.push("ASCII The quick brown fox 0123456789 ~!@#$%^&*()");
  let fg = "";
  let bg = "";
  for (let index = 0; index < 16; index += 1) {
    const code = index < 8 ? 30 + index : 90 + index - 8;
    fg += `${ESC}${code}mAa`;
    bg += `${ESC}${code + 10}m${index.toString(16)} `;
  }
  lines.push(`${fg}${ESC}0m`, `${bg}${ESC}0m`);
  let fg256 = "";
  let bg256 = "";
  for (let col = 0; col < COLS; col += 1) {
    const index = col < 40 ? 16 + col * 5 : 232 + (col - 40) * 3;
    fg256 += `${ESC}38;5;${index}m@`;
    bg256 += `${ESC}48;5;${index}m `;
  }
  lines.push(`${fg256}${ESC}0m`, `${bg256}${ESC}0m`);
  let fgRgb = "";
  let bgRgb = "";
  for (let col = 0; col < COLS; col += 1) {
    const r = Math.round((col / (COLS - 1)) * 255);
    fgRgb += `${ESC}38;2;${r};${255 - r};128m%`;
    bgRgb += `${ESC}48;2;${255 - r};64;${r}m `;
  }
  lines.push(`${fgRgb}${ESC}0m`, `${bgRgb}${ESC}0m`);
  lines.push(
    `${ESC}1mbold${ESC}0m ${ESC}3mitalic${ESC}0m ${ESC}4munder${ESC}0m ${ESC}9mstrike${ESC}0m ` +
      `${ESC}7minverse${ESC}0m ${ESC}2mfaint${ESC}0m ${ESC}7;31mred${ESC}0m ${ESC}1;4;33mall${ESC}0m`,
  );
  lines.push("", "$ cursor here");
  return `${ESC}2J${ESC}H${lines.join("\r\n")}`;
}

type Rgb = readonly [number, number, number];

function pixel(image: Pixels, x: number, y: number): Rgb {
  const at = (y * image.width + x) * 4;
  return [image.data[at] ?? 0, image.data[at + 1] ?? 0, image.data[at + 2] ?? 0];
}

function distance(a: Rgb, b: Rgb): number {
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}

interface CellReading {
  /** 整格平均色。 */
  readonly mean: Rgb;
  /** 出现最多的像素色：就是这一格的底色（或实心光标色）。 */
  readonly ground: Rgb;
  /** 格内离底色最远的距离（有没有墨、墨有多浓）。 */
  readonly farthest: number;
  /** 「浓墨」像素（离底色超过最远距离 60% 的像素）的平均色；没有墨就是 undefined。 */
  readonly ink: Rgb | undefined;
}

function mostCommon(image: Pixels, x0: number, y0: number, x1: number, y1: number): Rgb {
  const counts = new Map<number, number>();
  let best = 0;
  let bestCount = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const [r, g, b] = pixel(image, x, y);
      const key = (r << 16) | (g << 8) | b;
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      if (count > bestCount) {
        best = key;
        bestCount = count;
      }
    }
  }
  return [(best >> 16) & 0xff, (best >> 8) & 0xff, best & 0xff];
}

function readCell(image: Pixels, x0: number, y0: number, x1: number, y1: number): CellReading {
  const ground = mostCommon(image, x0, y0, x1, y1);
  const sum = [0, 0, 0];
  let farthest = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const color = pixel(image, x, y);
      sum[0] = (sum[0] ?? 0) + color[0];
      sum[1] = (sum[1] ?? 0) + color[1];
      sum[2] = (sum[2] ?? 0) + color[2];
      farthest = Math.max(farthest, distance(color, ground));
    }
  }
  const count = (x1 - x0) * (y1 - y0);
  const inkSum = [0, 0, 0];
  let inkCount = 0;
  if (farthest >= INK_PRESENT) {
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const color = pixel(image, x, y);
        if (distance(color, ground) < farthest * 0.6) continue;
        inkSum[0] = (inkSum[0] ?? 0) + color[0];
        inkSum[1] = (inkSum[1] ?? 0) + color[1];
        inkSum[2] = (inkSum[2] ?? 0) + color[2];
        inkCount += 1;
      }
    }
  }
  const average = (values: number[], total: number): Rgb => [
    (values[0] ?? 0) / total,
    (values[1] ?? 0) / total,
    (values[2] ?? 0) / total,
  ];
  return {
    mean: average(sum, count),
    ground,
    farthest,
    ink: inkCount ? average(inkSum, inkCount) : undefined,
  };
}

/**
 * 两张截图逐格比：
 * - 底色（格内出现最多的像素色）：16 / 256 / 真彩色底、反显、默认底露出表面、实心光标色。两个浏览器都比。
 * - `strict` 时再比「浓墨」平均色（字色）与整格平均色（字形粗细）：Chromium 上两边同一套 Canvas 2D 光栅、
 *   同样关掉 CoreText 笔画加粗，应逐格一致。WebKit 的 Worker 画布关不掉 CoreText 加粗（没有
 *   -webkit-font-smoothing，也不认 textRendering），字形更粗、抗锯齿边缘不同，只比底色；字形与 Ghostty 对齐
 *   由 SIGO-184 的 Rust 字体栈完成（偏差记在证据里）。
 */
function compareCells(left: Pixels, right: Pixels, strict: boolean) {
  expect([right.width, right.height], "两边画布像素尺寸应相同").toEqual([left.width, left.height]);
  const cellWidth = left.width / COLS;
  const cellHeight = left.height / ROWS;
  let worstMean = 0;
  let worstGround = 0;
  let worstInk = 0;
  const offenders: string[] = [];
  for (let row = 0; row < ROWS; row += 1) {
    for (let col = 0; col < COLS; col += 1) {
      const box = [
        Math.round(col * cellWidth),
        Math.round(row * cellHeight),
        Math.round((col + 1) * cellWidth),
        Math.round((row + 1) * cellHeight),
      ] as const;
      const a = readCell(left, ...box);
      const b = readCell(right, ...box);
      const mean = distance(a.mean, b.mean);
      const ground = distance(a.ground, b.ground);
      // 只一边有墨：一边是浓墨、另一边几乎全空才算画错（门槛附近的淡墨两边可能一边刚过线）。
      const ink =
        a.ink && b.ink
          ? distance(a.ink, b.ink)
          : Math.max(a.farthest, b.farthest) >= INK_STRONG &&
              Math.min(a.farthest, b.farthest) < INK_PRESENT / 2
            ? 255
            : 0;
      worstMean = Math.max(worstMean, mean);
      worstGround = Math.max(worstGround, ground);
      worstInk = Math.max(worstInk, ink);
      if (ground > GROUND_LIMIT || (strict && (ink > INK_LIMIT || mean > MEAN_LIMIT))) {
        offenders.push(
          `(${col},${row}) 底色差 ${ground.toFixed(0)}，墨色差 ${ink.toFixed(0)}，平均色差 ${mean.toFixed(1)}`,
        );
      }
    }
  }
  return { worstMean, worstGround, worstInk, offenders };
}

/**
 * 底色（像素值）差上限：同一个颜色两边应逐值相同，留 2 吸收合成取整。画错一种颜色（256 色立方错一级是 40，
 * 反显没换、默认底没露出表面）远超这个数。
 */
const GROUND_LIMIT = 2;
/** 墨色差上限：浓墨像素平均色，抗锯齿边缘被 60% 门槛筛掉，同色字剩个位数差异；字色画错是几十上百。 */
const INK_LIMIT = 24;
/** 有墨的门槛：格内最远像素离底色不到这个数就当空白格。 */
const INK_PRESENT = 48;
/** 浓墨：一边到了这个数而另一边几乎没有墨，就是一边漏画（或多画）了字。 */
const INK_STRONG = 96;
/** 整格平均色差上限（严格模式）：字形粗细一致时两边几乎相同。 */
const MEAN_LIMIT = 6;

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
    fontFamily: "monospace",
    fontSize: 16,
    cursorBlink: false,
    cursorStyle,
    theme: (await import("./testing/panes.ts")).PROBE_THEME,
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
/** 字形粗细只在 Chromium 上要求一致（见 compareCells）。 */
const STRICT = BROWSER === "chromium";

function report(name: string, result: ReturnType<typeof compareCells>) {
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
    const result = compareCells(left, right, STRICT);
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
      const result = compareCells(left, right, STRICT);
      report(style, result);
      expect(result.offenders).toEqual([]);
    });
  }
});
