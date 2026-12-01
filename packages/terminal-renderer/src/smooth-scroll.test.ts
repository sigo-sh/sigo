// 验收（SIGO-192）：回看历史按像素平滑滚动——停在两行之间时画面整体下移那么多像素，顶上露出上一行历史的
// 下半截，滚动条不跟着动；搜索匹配按 Ghostty 的默认高亮色画。期望值取自滚动前的截图（同一画面平移）与
// Ghostty 的默认 search-background（#FFE082）。
import { afterEach, beforeAll, describe, expect, test } from "vitest";
import { page } from "vitest/browser";

import { cellPixels, distance, ground, hexToRgb, settle } from "./testing/interaction.ts";
import type { Rgb } from "./testing/interaction.ts";
import {
  PROBE_THEME,
  mountPane,
  nextFrames,
  prerequisites,
  record,
  shoot,
} from "./testing/panes.ts";
import type { Pane, Pixels } from "./testing/panes.ts";

const GRID = { cols: 30, rows: 6 } as const;
const MARKER_COLUMN = 16;
const HISTORY_MARKER: Rgb = [0xcb, 0x49, 0x91];
const SCREEN_MARKER: Rgb = [0x23, 0xbd, 0x87];

/** 标记放在逐像素比较区域外，用它确认哪一行已经显示在截图顶部。 */
function marker(color: Rgb) {
  return `\x1b[${MARKER_COLUMN + 1}G\x1b[48;2;${color.join(";")}m  \x1b[0m`;
}

/** 30 行历史（H00–H29）后接 6 行屏幕内容（S0–S5，光标停在最后一行末尾）。 */
const SCREEN = [
  ...Array.from(
    { length: 30 },
    (_, index) =>
      `H${String(index).padStart(2, "0")} history${index === 29 ? marker(HISTORY_MARKER) : ""}`,
  ),
  ...Array.from(
    { length: 6 },
    (_, index) => `S${index} screen${index === 0 ? marker(SCREEN_MARKER) : ""}`,
  ),
].join("\r\n");

let skip: string | undefined;
let frames: ArrayBuffer[] = [];
const panes: Pane[] = [];

beforeAll(async () => {
  await page.viewport(1000, 600);
  skip = await prerequisites();
  if (skip) return;
  const recorded = await record([SCREEN], GRID.cols, GRID.rows);
  if (typeof recorded === "string") throw new Error(recorded);
  frames = recorded.flat();
});

afterEach(() => {
  for (const pane of panes.splice(0)) pane.cleanup();
});

async function mount(): Promise<Pane> {
  const pane = await mountPane({
    ...GRID,
    appearance: { fontFamily: "monospace", fontSize: 16, theme: PROBE_THEME },
  });
  panes.push(pane);
  for (const frame of frames) pane.push(frame);
  await settle(pane);
  await snapAt(pane, SCREEN_MARKER, 0.5);
  return pane;
}

function canvasOf(pane: Pane): HTMLCanvasElement {
  const element = pane.host.querySelector("canvas");
  if (!element) throw new Error("视图里没有画布");
  return element;
}

const snap = (pane: Pane) => shoot(canvasOf(pane));

async function snapAt(pane: Pane, color: Rgb, row: number) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await nextFrames(2);
    const image = await snap(pane);
    const x = Math.floor(((MARKER_COLUMN + 0.5) * image.width) / GRID.cols);
    const y = Math.floor((row * image.height) / GRID.rows);
    if (distance(pixel(image, x, y), color) <= 8) return image;
  }
  throw new Error("滚动样本的底色标记未在预期位置上屏。");
}

function wheel(pane: Pane, deltaY: number) {
  canvasOf(pane).dispatchEvent(
    new WheelEvent("wheel", {
      deltaY,
      deltaMode: WheelEvent.DOM_DELTA_PIXEL,
      bubbles: true,
      cancelable: true,
    }),
  );
}

function pixel(image: Pixels, x: number, y: number): Rgb {
  const at = (y * image.width + x) * 4;
  return [image.data[at] ?? 0, image.data[at + 1] ?? 0, image.data[at + 2] ?? 0];
}

/** `after` 的第 y 行与 `before` 的第 y - shift 行逐像素比（只看左边 width 像素），返回超过 limit 的像素数。 */
function shiftedMismatch(before: Pixels, after: Pixels, shift: number, width: number, limit = 8) {
  let bad = 0;
  for (let y = shift; y < after.height; y++)
    for (let x = 0; x < width; x++)
      if (distance(pixel(after, x, y), pixel(before, x, y - shift)) > limit) bad += 1;
  return bad;
}

/** 一段像素行里离底色最远的距离（有没有墨）。 */
function bandInk(image: Pixels, top: number, bottom: number, width: number) {
  const base = hexToRgb(PROBE_THEME.background);
  let most = 0;
  for (let y = top; y < bottom; y++)
    for (let x = 0; x < width; x++) most = Math.max(most, distance(pixel(image, x, y), base));
  return most;
}

describe("平滑滚动", () => {
  test("停在两行之间：画面按像素整体下移，顶上露出上一行历史的下半截", async (context) => {
    if (skip) return context.skip(skip);
    const pane = await mount();
    const before = await snap(pane);
    const height = pane.view.cellSize.height;
    wheel(pane, -height * 0.5);
    await settle(pane);
    const after = await snapAt(pane, HISTORY_MARKER, 0.25);
    const scale = after.height / (GRID.rows * height);
    const shift = Math.round(height * 0.5 * scale);
    // 只比左边 12 格（避开右边的滚动条）。
    const width = Math.round(12 * pane.view.cellSize.width * scale);
    const total = (after.height - shift) * width;
    expect(shiftedMismatch(before, after, shift, width)).toBeLessThan(total * 0.01);
    // 顶上那一截是历史最近一行（H29 history）的下半截：有墨。
    expect(bandInk(after, 0, shift, width)).toBeGreaterThan(48);
    expect(pane.view.getScroll().offset).toBe(0);
  });

  test("跨过整行后回到整行对齐的画面", async (context) => {
    if (skip) return context.skip(skip);
    const pane = await mount();
    const height = pane.view.cellSize.height;
    wheel(pane, -height * 0.5);
    await settle(pane);
    wheel(pane, -height * 0.5);
    await settle(pane);
    const whole = await snapAt(pane, HISTORY_MARKER, 0.5);
    pane.view.scrollTo(0);
    pane.view.scrollTo(1);
    await settle(pane);
    const direct = await snapAt(pane, HISTORY_MARKER, 0.5);
    expect(
      shiftedMismatch(
        direct,
        whole,
        0,
        whole.width - Math.round(20 * (whole.width / (GRID.cols * pane.view.cellSize.width))),
      ),
    ).toBe(0);
  });
});

describe("搜索高亮", () => {
  test("匹配格铺 Ghostty 默认的搜索底色（#FFE082）", async (context) => {
    if (skip) return context.skip(skip);
    const pane = await mount();
    // 渲染器测试没有 Host：直接推一份带匹配的交互图层（视口第 5 行第 0–1 格）。
    pane.renderer.overlay({
      history: null,
      selection: null,
      link: null,
      scrollbar: null,
      preedit: null,
      matches: { spans: Uint32Array.of(5, 0, 5, 1), active: -1 },
    });
    await settle(pane);
    // Worker 已处理图层变更。WebKit 仍可能先截到上一帧，等到这两个格子同时符合预期。
    await expect
      .poll(async () => {
        await nextFrames(2);
        const image = await snap(pane);
        return Math.max(
          distance(ground(cellPixels(image, GRID, 0, 5)), hexToRgb("#ffe082")),
          distance(ground(cellPixels(image, GRID, 4, 5)), hexToRgb(PROBE_THEME.background)),
        );
      })
      .toBeLessThanOrEqual(2);
  });
});
