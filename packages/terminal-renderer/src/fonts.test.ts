// 字体栈验收（SIGO-184）：渲染器画中英混排、emoji、Powerline、连字、方框线与块元素，按上屏像素断言
// ——方框线跨格不断、宽字符两半都有墨、emoji 是彩色的、Powerline 箭头贴着前一格的底色、2x DPR 线宽翻倍、
// DPR 变化（跨屏）后画布跟着重定像素尺寸。
import { afterEach, beforeAll, describe, expect, test } from "vitest";
import { page } from "vitest/browser";

import {
  PROBE_FONT,
  PROBE_THEME,
  mountPane,
  nextFrames,
  prerequisites,
  record,
  shoot,
} from "./testing/panes.ts";
import type { Pane, Pixels } from "./testing/panes.ts";
import { SAMPLE_AT, SAMPLE_COLS, SAMPLE_ROWS, fontSampleScreen } from "./testing/samples.ts";

type Rgb = readonly [number, number, number];

const BACKGROUND: Rgb = [0x10, 0x14, 0x18];
/** 离底色这么远才算「有墨」。 */
const INK = 96;
const PRESENTATION_MARKER = {
  col: SAMPLE_COLS - 4,
  row: SAMPLE_ROWS - 1,
  color: [0xcb, 0x49, 0x91],
} as const;

let skip: string | undefined;
let frames: ArrayBuffer[] = [];
const panes: Pane[] = [];

beforeAll(async () => {
  await page.viewport(1200, 800);
  skip = await prerequisites();
  if (skip) return;
  const { col, row, color } = PRESENTATION_MARKER;
  const marker = `\x1b[${row + 1};${col + 1}H\x1b[48;2;${color.join(";")}m  \x1b[0m`;
  const recorded = await record([fontSampleScreen() + marker], SAMPLE_COLS, SAMPLE_ROWS);
  if (typeof recorded === "string") throw new Error(recorded);
  frames = recorded.flat();
});

afterEach(() => {
  for (const pane of panes.splice(0)) pane.cleanup();
});

function pixel(image: Pixels, x: number, y: number): Rgb {
  const at = (Math.floor(y) * image.width + Math.floor(x)) * 4;
  return [image.data[at] ?? 0, image.data[at + 1] ?? 0, image.data[at + 2] ?? 0];
}

function distance(a: Rgb, b: Rgb): number {
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}

function inked(image: Pixels, x: number, y: number): boolean {
  return distance(pixel(image, x, y), BACKGROUND) >= INK;
}

/**
 * WebKit 在 GPU 回执后可能还没上屏。等同一份样本里独立的底色标记，避免把旧画面或未完整合成的像素当作样本。
 */
async function shootPresented(canvas: HTMLCanvasElement): Promise<Pixels> {
  const { col, row, color } = PRESENTATION_MARKER;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await nextFrames(2);
    const image = await shoot(canvas);
    const { x0, x1, y0, y1 } = cellBox(image, col, row);
    const center = pixel(image, (x0 + x1) / 2, (y0 + y1) / 2);
    if (distance(center, color) <= 8) return image;
  }
  throw new Error("字体样本的底色标记未上屏。");
}

/** 按 DPR 挂一个新渲染器窗格、喂样本、截图。 */
async function sample(dpr: number) {
  const own = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, get: () => dpr });
  try {
    const appearance = {
      fontFamily: PROBE_FONT,
      fontSize: 16,
      cursorBlink: false,
      theme: PROBE_THEME,
    };
    const pane = await mountPane({ cols: SAMPLE_COLS, rows: SAMPLE_ROWS, appearance });
    panes.push(pane);
    for (const frame of frames) pane.push(frame);
    await pane.settle();
    const canvas = pane.host.querySelector("canvas");
    if (!canvas) throw new Error("视图里没有画布");
    const image = await shootPresented(canvas);
    return { pane, canvas, image };
  } finally {
    if (own) Object.defineProperty(window, "devicePixelRatio", own);
    else Reflect.deleteProperty(window, "devicePixelRatio");
  }
}

/** 截图里一格的像素范围（截图的像素比可能与画布不同，按比例换算）。 */
function cellBox(image: Pixels, col: number, row: number, cells = 1) {
  const cellWidth = image.width / SAMPLE_COLS;
  const cellHeight = image.height / SAMPLE_ROWS;
  return {
    x0: Math.round(col * cellWidth),
    x1: Math.round((col + cells) * cellWidth),
    y0: Math.round(row * cellHeight),
    y1: Math.round((row + 1) * cellHeight),
  };
}

function inkRows(image: Pixels, box: ReturnType<typeof cellBox>): number[] {
  const rows: number[] = [];
  for (let y = box.y0; y < box.y1; y += 1) {
    let any = false;
    for (let x = box.x0; x < box.x1 && !any; x += 1) any = inked(image, x, y);
    if (any) rows.push(y);
  }
  return rows;
}

describe("新渲染器字体栈", () => {
  for (const dpr of [1, 2]) {
    test(`${dpr}x DPR：方框线跨格不断、线宽按 DPR`, async (context) => {
      if (skip) return context.skip(skip);
      const { canvas, image } = await sample(dpr);
      // 画布按 DPR 定像素尺寸（截图按页面真实像素比取，2x 画布在 1x 页面上会被缩小显示，线宽在 Rust 单测里验）。
      expect(
        Math.abs(canvas.width - Number.parseFloat(canvas.style.width) * dpr),
      ).toBeLessThanOrEqual(1);
      // 横线：第 0 行第 1–20 列的 ─，线所在的像素行从左到右每个像素都有墨（格与格之间不断）。
      const { col, row, width } = SAMPLE_AT.boxTop;
      const line = cellBox(image, col + 1, row, width - 2);
      const lineRows = inkRows(image, line);
      expect(lineRows.length, "横线有墨的像素行").toBeGreaterThan(0);
      expect(lineRows.length, "细线不超过 2 像素行").toBeLessThanOrEqual(2);
      for (const y of lineRows) {
        for (let x = line.x0; x < line.x1; x += 1) {
          expect(inked(image, x, y), `横线在 (${x},${y}) 断开`).toBe(true);
        }
      }
      // 竖线：第 0 列从第 0 行（┌ 的下半）经第 1、2 行（│）到第 3 行（└ 的上半），某一像素列上下连续。
      const top = cellBox(image, 0, 0);
      const bottom = cellBox(image, 0, SAMPLE_AT.boxBottom.row);
      const middleY0 = Math.round((top.y0 + top.y1) / 2) + 2;
      const middleY1 = Math.round((bottom.y0 + bottom.y1) / 2) - 2;
      const columns: number[] = [];
      for (let x = top.x0; x < top.x1; x += 1) {
        let continuous = true;
        for (let y = middleY0; y < middleY1 && continuous; y += 1) continuous = inked(image, x, y);
        if (continuous) columns.push(x);
      }
      expect(columns.length, "竖线跨行连续").toBeGreaterThan(0);
    });
  }

  test("中日韩宽字符两半都有墨，emoji 是彩色的", async (context) => {
    if (skip) return context.skip(skip);
    const { image } = await sample(2);
    const cjk = cellBox(image, SAMPLE_AT.cjk.col, SAMPLE_AT.cjk.row, 2);
    const half = Math.round((cjk.x0 + cjk.x1) / 2);
    expect(inkRows(image, { ...cjk, x1: half }).length).toBeGreaterThan(4);
    expect(inkRows(image, { ...cjk, x0: half }).length).toBeGreaterThan(4);
    const emoji = cellBox(image, SAMPLE_AT.emoji.col, SAMPLE_AT.emoji.row, 2);
    let colored = 0;
    for (let y = emoji.y0; y < emoji.y1; y += 1) {
      for (let x = emoji.x0; x < emoji.x1; x += 1) {
        const [r, g, b] = pixel(image, x, y);
        if (Math.max(r, g, b) - Math.min(r, g, b) > 80) colored += 1;
      }
    }
    expect(colored, "😀 的像素里有饱和色").toBeGreaterThan(20);
  });

  test("Powerline 箭头与前一格的底色无缝相接", async (context) => {
    if (skip) return context.skip(skip);
    const { image } = await sample(2);
    const arrow = cellBox(image, SAMPLE_AT.powerline.col, SAMPLE_AT.powerline.row);
    const before = pixel(image, arrow.x0 - 1, (arrow.y0 + arrow.y1) / 2);
    // 箭头最左一列（中段）与前一格的蓝底同色，没有缝。
    for (let y = arrow.y0 + 4; y < arrow.y1 - 4; y += 1) {
      expect(distance(pixel(image, arrow.x0, y), before), `(${arrow.x0},${y})`).toBeLessThanOrEqual(
        8,
      );
    }
    // 尖端在右边中间，右上角是底色。
    expect(distance(pixel(image, arrow.x1 - 1, arrow.y0), BACKGROUND)).toBeLessThan(INK);
  });

  test("连字 -> 的墨迹横跨两格", async (context) => {
    if (skip) return context.skip(skip);
    const { image } = await sample(2);
    const box = cellBox(image, SAMPLE_AT.ligature.col, SAMPLE_AT.ligature.row, 2);
    const middle = Math.round((box.x0 + box.x1) / 2);
    // 两格交界处那一列有墨（连字的横线连过去）；不连字的「-」「>」之间是空的。
    let joined = false;
    for (let y = box.y0; y < box.y1 && !joined; y += 1)
      joined = inked(image, middle, y) && inked(image, middle - 1, y);
    expect(joined).toBe(true);
  });

  test("DPR 变化（窗口跨屏）后画布按新 DPR 重定像素尺寸", async (context) => {
    if (skip) return context.skip(skip);
    // 媒体查询换成可手动触发的替身（挂视图之前换上，渲染器的跟踪用的就是它）：模拟窗口拖到 2x 屏。
    const original = window.matchMedia;
    const queries: EventTarget[] = [];
    window.matchMedia = (query: string) => {
      const target = new EventTarget();
      queries.push(target);
      return Object.assign(target, { media: query, matches: true }) as unknown as MediaQueryList;
    };
    const own = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");
    try {
      const { pane, canvas } = await sample(1);
      const before = canvas.width;
      Object.defineProperty(window, "devicePixelRatio", { configurable: true, get: () => 2 });
      for (const query of queries.splice(0)) query.dispatchEvent(new Event("change"));
      await pane.settle();
      const after = pane.host.querySelector("canvas");
      expect(after?.width).toBe(Math.round(before * 2));
      // 换了查询（2dppx），再变回 1x 也能收到。
      expect(queries.length).toBeGreaterThan(0);
    } finally {
      window.matchMedia = original;
      if (own) Object.defineProperty(window, "devicePixelRatio", own);
      else Reflect.deleteProperty(window, "devicePixelRatio");
    }
  });
});
