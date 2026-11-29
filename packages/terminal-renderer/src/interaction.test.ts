// 验收（SIGO-185）：新渲染器画出现有终端视图的全部交互效果——选区高亮、链接下划线、可拖动滚动条、回看历史、
// 光标闪烁、输入法预编辑——并与现有渲染器（CanvasRenderer + DOM 预编辑覆盖层）并排截图逐格一致；中文输入法的
// 候选框锚点与确认回车在新渲染器下照旧。断言沿用 terminal-view 对应测试（selection / links / scrollbar /
// preedit / ime-caret / ime-commit）的口径，改写到「同一份 Host 帧喂两个窗格」的接缝上。
import { afterEach, beforeAll, describe, expect, test } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";

import {
  cellPixels,
  cellPoint,
  columnBrighter,
  commit,
  compose,
  distance,
  drag,
  ground,
  groundOffenders,
  hexToRgb,
  isChromium,
  mouseAt,
  resetIme,
  rootOf,
  screenOf,
  settle,
} from "./testing/interaction.ts";
import type { Rgb } from "./testing/interaction.ts";
import {
  PROBE_THEME,
  mountPane,
  prerequisites,
  record,
  saveSideBySide,
  shoot,
} from "./testing/panes.ts";
import type { Pane } from "./testing/panes.ts";

const GRID = { cols: 40, rows: 6 } as const;
const HISTORY_LINES = 30;
/** 历史行数：34 行输出、屏幕 6 行。 */
const SCROLLBACK = HISTORY_LINES + 4 - 6;
/**
 * 30 行历史（L0–L29）后接四行内容与提示符。屏幕 6 行：L28、L29、hello world、second line、链接行、「$ 」
 * （光标在第 5 行第 2 列）。
 */
const SCREEN = [
  ...Array.from({ length: HISTORY_LINES }, (_, index) => `L${index}`),
  "hello world",
  "second line",
  "see https://example.com/a ok",
  "$ ",
].join("\r\n");
const CURSOR = { col: 2, row: 5 } as const;
/** CanvasRenderer 的默认选区底色（PROBE_THEME 没给）。 */
const SELECTION = hexToRgb("#d4d4d4");
const BACKGROUND = hexToRgb(PROBE_THEME.background);
const FOREGROUND = hexToRgb(PROBE_THEME.foreground);
const CURSOR_COLOR = hexToRgb(PROBE_THEME.cursor);
/** 底色逐值相同，留 2 吸收合成取整（同 render.test）。 */
const GROUND_LIMIT = 2;
const BROWSER = isChromium ? "chromium" : "webkit";

let skip: string | undefined;
let frames: ArrayBuffer[] = [];
const panes: Pane[] = [];

beforeAll(async () => {
  await page.viewport(1200, 800);
  skip = await prerequisites();
  if (skip) return;
  const recorded = await record([SCREEN], GRID.cols, GRID.rows);
  if (typeof recorded === "string") throw new Error(recorded);
  frames = recorded.flat();
});

afterEach(() => {
  for (const pane of panes.splice(0)) pane.cleanup();
  resetIme();
});

async function mount(gpu: boolean, cursorBlink = false): Promise<Pane> {
  const pane = await mountPane({
    gpu,
    ...GRID,
    appearance: { fontFamily: "monospace", fontSize: 16, cursorBlink, theme: PROBE_THEME },
  });
  panes.push(pane);
  for (const frame of frames) pane.push(frame);
  await settle(pane);
  // Playwright WebKit：新建的 WebGPU 画布在页面第一次截图里恒为白（之后的截图正常），先空截一张。
  if (gpu) await shoot(canvasOf(pane));
  return pane;
}

async function mountBoth() {
  return { canvas: await mount(false), gpu: await mount(true) };
}

function canvasOf(pane: Pane): HTMLCanvasElement {
  const element = pane.host.querySelector("canvas");
  if (!element) throw new Error("视图里没有画布");
  return element;
}

const snap = (pane: Pane) => shoot(canvasOf(pane));

/** 偏蓝的像素只可能来自链接下划线（测试主题的前景、底色都是灰阶，文字里没有蓝）。 */
function hasUnderline(pixels: readonly Rgb[]) {
  return pixels.some(([r, , b]) => b - r > 40);
}

function hasColor(pixels: readonly Rgb[], color: Rgb) {
  return pixels.some((pixel) => distance(pixel, color) <= 40);
}

/** 格内离底色最远的距离（有没有墨）。 */
function ink(pixels: readonly Rgb[]) {
  const base = ground(pixels);
  return Math.max(...pixels.map((pixel) => distance(pixel, base)));
}

/** 墨的门槛（同 render.test 的 INK_PRESENT）。 */
const INK_PRESENT = 48;

async function compareWhole(name: string, canvas: Pane, gpu: Pane) {
  const left = await snap(canvas);
  const right = await snap(gpu);
  await saveSideBySide(`interaction-${name}-${BROWSER}`, left, right);
  expect(groundOffenders(left, right, GRID, GROUND_LIMIT)).toEqual([]);
  return { left, right };
}

describe("选区", () => {
  test("跨行拖选：选区文本正确，高亮与现有渲染器逐格一致", async (context) => {
    if (skip) return context.skip(skip);
    const { canvas, gpu } = await mountBoth();
    for (const pane of [canvas, gpu]) drag(pane, [6, 2], [5, 3]);
    expect(gpu.view.getSelection()).toBe("world\nsecond");
    // 点进终端会聚焦它：两边都失焦，光标同为空心框再比。
    gpu.view.blur();
    await settle(canvas, gpu);
    const { right } = await compareWhole("selection", canvas, gpu);
    expect(distance(ground(cellPixels(right, GRID, 8, 2)), SELECTION)).toBeLessThanOrEqual(2);
    expect(distance(ground(cellPixels(right, GRID, 2, 2)), SELECTION)).toBeGreaterThan(40);
    expect(distance(ground(cellPixels(right, GRID, 6, 3)), SELECTION)).toBeGreaterThan(40);
  });

  test("单击清除选区后高亮消失", async (context) => {
    if (skip) return context.skip(skip);
    const gpu = await mount(true);
    drag(gpu, [6, 2], [5, 3]);
    await settle(gpu);
    mouseAt(screenOf(gpu), "mousedown", cellPoint(gpu, 0, 0));
    mouseAt(document, "mouseup", cellPoint(gpu, 0, 0));
    await settle(gpu);
    expect(gpu.view.getSelection()).toBe("");
    const shot = await snap(gpu);
    expect(distance(ground(cellPixels(shot, GRID, 8, 2)), BACKGROUND)).toBeLessThanOrEqual(2);
  });
});

describe("链接", () => {
  test("悬停时整段 URL 画下划线、指针变手形，与现有渲染器同列；移开后消失", async (context) => {
    if (skip) return context.skip(skip);
    const { canvas, gpu } = await mountBoth();
    for (const pane of [canvas, gpu]) mouseAt(screenOf(pane), "mousemove", cellPoint(pane, 8, 4));
    await settle(canvas, gpu);
    const left = await snap(canvas);
    const right = await snap(gpu);
    await saveSideBySide(`interaction-link-${BROWSER}`, left, right);
    const underlined = (shot: typeof left) =>
      Array.from({ length: GRID.cols }, (_, col) => hasUnderline(cellPixels(shot, GRID, col, 4)));
    // 「https://example.com/a」在第 4 至 24 列。
    const expected = Array.from({ length: GRID.cols }, (_, col) => col >= 4 && col <= 24);
    expect(underlined(right)).toEqual(expected);
    expect(underlined(left)).toEqual(expected);
    expect(rootOf(gpu).style.cursor).toBe("pointer");

    mouseAt(screenOf(gpu), "mousemove", cellPoint(gpu, 1, 0));
    await settle(gpu);
    expect(underlined(await snap(gpu)).some(Boolean)).toBe(false);
    expect(rootOf(gpu).style.cursor).toBe("");
  });
});

/** 滚动条竖条（距右边 4px、宽 8px）中线的截图 x。 */
function stripColumn(pane: Pane, width: number) {
  const rect = screenOf(pane).getBoundingClientRect();
  return Math.round(((rect.width - 8) / rect.width) * width);
}

describe("滚动条", () => {
  test("有历史时指针移入出现、移出消失，与现有渲染器逐格一致", async (context) => {
    if (skip) return context.skip(skip);
    const { canvas, gpu } = await mountBoth();
    for (const pane of [canvas, gpu]) mouseAt(rootOf(pane), "mouseenter", { x: 0, y: 0 });
    await settle(canvas, gpu);
    const { left, right } = await compareWhole("scrollbar", canvas, gpu);
    const strip = (shot: typeof right) =>
      columnBrighter(shot, stripColumn(gpu, shot.width), BACKGROUND, 6);
    expect(strip(right).filter(Boolean).length).toBeGreaterThan(20);
    expect(strip(right)).toEqual(strip(left));

    mouseAt(rootOf(gpu), "mouseleave", { x: 0, y: 0 });
    await settle(gpu);
    expect(strip(await snap(gpu)).some(Boolean)).toBe(false);
  });

  test("拖动滑块到顶看到最早的历史，拖回底部回到最新；不产生选区或输入", async (context) => {
    if (skip) return context.skip(skip);
    const gpu = await mount(true);
    const inputs: unknown[] = [];
    gpu.view.on("input", (input) => inputs.push(input));
    mouseAt(rootOf(gpu), "mouseenter", { x: 0, y: 0 });
    await settle(gpu);
    const rect = screenOf(gpu).getBoundingClientRect();
    const x = rect.right - 8;
    // 贴底时滑块在轨道底部：从底部往上 6px 处按下。
    const start = { x, y: rect.bottom - 6 };
    const scrollback = gpu.view.getScroll().scrollbackLength;
    expect(scrollback).toBe(SCROLLBACK);
    mouseAt(screenOf(gpu), "mousedown", start);
    mouseAt(document, "mousemove", { x, y: rect.top - 50 }, { buttons: 1 });
    mouseAt(document, "mouseup", { x, y: rect.top - 50 });
    expect(gpu.view.getScroll().offset).toBe(scrollback);
    await settle(gpu);
    // 视口第 0 行是最早的历史「L0」：有墨。
    const top = await snap(gpu);
    expect(ink(cellPixels(top, GRID, 0, 0))).toBeGreaterThan(INK_PRESENT);

    mouseAt(screenOf(gpu), "mousedown", { x, y: rect.top + 6 });
    mouseAt(document, "mousemove", { x, y: rect.bottom + 50 }, { buttons: 1 });
    mouseAt(document, "mouseup", { x, y: rect.bottom + 50 });
    expect(gpu.view.getScroll().offset).toBe(0);
    expect(gpu.view.getSelection()).toBe("");
    expect(inputs).toEqual([]);
  });
});

describe("回看历史", () => {
  test("回看时视口顶部画历史行、屏幕行下移、不画光标，与现有渲染器逐格一致", async (context) => {
    if (skip) return context.skip(skip);
    const { canvas, gpu } = await mountBoth();
    for (const pane of [canvas, gpu]) {
      pane.view.focus();
      pane.view.scrollTo(4);
    }
    await settle(canvas, gpu);
    const { left, right } = await compareWhole("history", canvas, gpu);
    // 有墨的格子两边一致（WebKit 字形偏粗只影响墨量，不影响有没有墨）。
    const inked = (shot: typeof left) =>
      Array.from({ length: GRID.rows }, (_, row) =>
        Array.from({ length: GRID.cols }, (_, col) =>
          ink(cellPixels(shot, GRID, col, row)) >= INK_PRESENT ? 1 : 0,
        ).join(""),
      );
    expect(inked(right)).toEqual(inked(left));
    // 视口第 0 行是历史 L24（回看 4 行：L24–L29 后接 hello world、second line 的前两行）。
    expect(inked(right)[0]?.startsWith("111")).toBe(true);
    expect(hasColor(cellPixels(right, GRID, CURSOR.col, CURSOR.row), CURSOR_COLOR)).toBe(false);
  });
});

describe("光标", () => {
  test("闪烁：光标格亮暗交替，其余格子不变", async (context) => {
    if (skip) return context.skip(skip);
    const gpu = await mount(true, true);
    gpu.view.focus();
    await settle(gpu);
    const seen = new Set<string>();
    let reference: Awaited<ReturnType<typeof snap>> | undefined;
    const deadline = performance.now() + 2500;
    while (performance.now() < deadline && seen.size < 2) {
      const shot = await snap(gpu);
      reference ??= shot;
      const cursor = ground(cellPixels(shot, GRID, CURSOR.col, CURSOR.row));
      if (distance(cursor, CURSOR_COLOR) <= 2) seen.add("on");
      if (distance(cursor, BACKGROUND) <= 2) seen.add("off");
      // 光标格以外的格子底色始终不变。
      const others = groundOffenders(reference, shot, GRID, GROUND_LIMIT).filter(
        (entry) => !entry.startsWith(`(${CURSOR.col},${CURSOR.row})`),
      );
      expect(others).toEqual([]);
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    expect([...seen].sort()).toEqual(["off", "on"]);
  });
});

/** 当前聚焦输入元素相对画面左上角的矩形（候选框锚点）。 */
function focusedInputRect(pane: Pane) {
  const origin = screenOf(pane).getBoundingClientRect();
  const input = document.activeElement;
  if (!(input instanceof HTMLElement)) throw new Error("没有聚焦的输入元素");
  const rect = input.getBoundingClientRect();
  return {
    left: Math.round(rect.left - origin.left),
    top: Math.round(rect.top - origin.top),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
}

function cellRect(pane: Pane, col: number, row: number) {
  const { width, height } = pane.view.cellSize;
  return {
    left: Math.round(col * width),
    top: Math.round(row * height),
    width: Math.round(width),
    height: Math.round(height),
  };
}

describe("输入法预编辑", () => {
  test("预编辑串从光标格起画在后面的格子上（宽字符占 2 格），底色与现有覆盖层一致，确认后消失", async (context) => {
    if (skip) return context.skip(skip);
    const canvas = await mount(false);
    canvas.view.focus();
    await compose("中a");
    await settle(canvas);
    const left = await snap(canvas);
    await commit("中a");
    resetIme();
    const gpu = await mount(true);
    gpu.view.focus();
    await compose("中a");
    await settle(gpu);
    const right = await snap(gpu);
    await saveSideBySide(`interaction-preedit-${BROWSER}`, left, right);
    // 「中」盖住第 2–3 列，「a」在第 4 列：都有前景色的字形或下划线；第 5 列不受影响。
    const covered = (shot: typeof right) =>
      [2, 3, 4, 5].map((col) => hasColor(cellPixels(shot, GRID, col, CURSOR.row), FOREGROUND));
    expect(covered(right)).toEqual([true, true, true, false]);
    expect(covered(left)).toEqual([true, true, true, false]);
    for (const col of [2, 3, 4]) {
      const a = ground(cellPixels(left, GRID, col, CURSOR.row));
      const b = ground(cellPixels(right, GRID, col, CURSOR.row));
      expect(distance(a, b), `第 ${col} 列底色`).toBeLessThanOrEqual(GROUND_LIMIT);
    }
    // 已有内容不被推开：第 4 行的链接行照旧。
    expect(ink(cellPixels(right, GRID, 0, 4))).toBeGreaterThan(INK_PRESENT);

    await commit("中a");
    await settle(gpu);
    const after = await snap(gpu);
    expect(
      [3, 4].map((col) => hasColor(cellPixels(after, GRID, col, CURSOR.row), FOREGROUND)),
    ).toEqual([false, false]);
  });
});

/** 组合中按下的键：Chromium 经 CDP 发真实按键，WebKit 合成 keyCode 229（同 terminal-view 的 ime-commit）。 */
async function enterDuringComposition() {
  if (!isChromium) return;
  for (const type of ["rawKeyDown", "keyUp"] as const) {
    await cdp().send("Input.dispatchKeyEvent", {
      type,
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
    });
  }
}

describe("中文输入法验收（新渲染器）", () => {
  test("组合期间唯一输入框（候选框锚点）贴住光标格", async (context) => {
    if (skip) return context.skip(skip);
    const gpu = await mount(true);
    gpu.view.focus();
    await compose("ni");
    await settle(gpu);
    expect(focusedInputRect(gpu)).toEqual(cellRect(gpu, CURSOR.col, CURSOR.row));
  });

  test("选字回车只发出一次确认的文字，回车本身不发出", async (context) => {
    if (skip) return context.skip(skip);
    const gpu = await mount(true);
    const inputs: { kind: string; data: string }[] = [];
    gpu.view.on("input", (input) => inputs.push({ kind: input.kind, data: input.data }));
    gpu.view.focus();
    await compose("n");
    await compose("ni");
    await enterDuringComposition();
    await commit("你");
    await userEvent.keyboard("a");
    expect(inputs).toEqual([
      { kind: "text", data: "你" },
      { kind: "key", data: "a" },
    ]);
  });
});
