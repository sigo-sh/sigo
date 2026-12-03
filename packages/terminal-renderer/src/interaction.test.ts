// 验收（SIGO-185）：渲染器画出终端视图的全部交互效果——选区高亮、链接下划线、可拖动滚动条、回看历史、
// 光标闪烁、输入法预编辑；中文输入法的候选框锚点与确认回车照旧。SIGO-187 删掉旧渲染器后，期望改为固定值：
// 颜色取测试主题与默认选区色，墨位取画面内容（哪几格有字），不再与旧渲染器并排比较。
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
import { PROBE_THEME, mountPane, nextFrames, prerequisites, shoot } from "./testing/panes.ts";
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
/** 默认选区底色（PROBE_THEME 没给）。 */
const SELECTION = hexToRgb("#d4d4d4");
const BACKGROUND = hexToRgb(PROBE_THEME.background);
const FOREGROUND = hexToRgb(PROBE_THEME.foreground);
const CURSOR_COLOR = hexToRgb(PROBE_THEME.cursor);
/** 底色逐值相同，留 2 吸收合成取整（同 render.test）。 */
const GROUND_LIMIT = 2;

let skip: string | undefined;
const panes: Pane[] = [];

beforeAll(async () => {
  await page.viewport(1200, 800);
  skip = await prerequisites();
});

afterEach(() => {
  for (const pane of panes.splice(0)) pane.cleanup();
  resetIme();
});

async function mount(cursorBlink = false): Promise<Pane> {
  const pane = await mountPane({
    ...GRID,
    appearance: { fontFamily: "monospace", fontSize: 16, cursorBlink, theme: PROBE_THEME },
  });
  panes.push(pane);
  pane.write(SCREEN);
  await settle(pane);
  // Playwright WebKit：新建的 WebGPU 画布在页面第一次截图里恒为白（之后的截图正常），先空截一张。
  await shoot(canvasOf(pane));
  return pane;
}

function canvasOf(pane: Pane): HTMLCanvasElement {
  const element = pane.host.querySelector("canvas");
  if (!element) throw new Error("视图里没有画布");
  return element;
}

const snap = (pane: Pane) => shoot(canvasOf(pane));

type Shot = Awaited<ReturnType<typeof snap>>;

/** 截图等画面变到预期最多等几轮（每轮两个显示帧再截一张）。按帧数计，不看墙钟：负载高时帧变慢，轮数照旧。 */
const PAINT_ATTEMPTS = 30;

/**
 * 反复截图直到 `ready` 成立或用完轮数，返回最后一张，断言照旧写在调用处。WebKit 里 Worker 的 WebGPU 画布在 GPU
 * 做完后何时上屏不定，settle 之后的第一张截图偶尔还是上一帧（SIGO-192 偏差 8），多等固定帧数不能根治；
 * 轮询到画面就绪才是稳定的等待。用完轮数不抛，让调用处的断言给出具体差异。
 */
async function snapUntil(pane: Pane, ready: (shot: Shot) => boolean): Promise<Shot> {
  let shot = await snap(pane);
  for (let attempt = 0; attempt < PAINT_ATTEMPTS && !ready(shot); attempt += 1) {
    await nextFrames(2);
    shot = await snap(pane);
  }
  return shot;
}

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

describe("选区", () => {
  test("跨行拖选：选区文本正确，选中的格子铺选区底色", async (context) => {
    if (skip) return context.skip(skip);
    const gpu = await mount();
    drag(gpu, [6, 2], [5, 3]);
    expect(gpu.view.getSelection()).toBe("world\nsecond");
    gpu.view.blur();
    await settle(gpu);
    const right = await snapUntil(
      gpu,
      (shot) => distance(ground(cellPixels(shot, GRID, 8, 2)), SELECTION) <= 2,
    );
    expect(distance(ground(cellPixels(right, GRID, 8, 2)), SELECTION)).toBeLessThanOrEqual(2);
    expect(distance(ground(cellPixels(right, GRID, 2, 2)), SELECTION)).toBeGreaterThan(40);
    expect(distance(ground(cellPixels(right, GRID, 6, 3)), SELECTION)).toBeGreaterThan(40);
  });

  test("单击清除选区后高亮消失", async (context) => {
    if (skip) return context.skip(skip);
    const gpu = await mount();
    drag(gpu, [6, 2], [5, 3]);
    await settle(gpu);
    mouseAt(screenOf(gpu), "mousedown", cellPoint(gpu, 0, 0));
    mouseAt(document, "mouseup", cellPoint(gpu, 0, 0));
    await settle(gpu);
    expect(gpu.view.getSelection()).toBe("");
    const shot = await snapUntil(
      gpu,
      (image) => distance(ground(cellPixels(image, GRID, 8, 2)), BACKGROUND) <= 2,
    );
    expect(distance(ground(cellPixels(shot, GRID, 8, 2)), BACKGROUND)).toBeLessThanOrEqual(2);
  });
});

describe("链接", () => {
  test("悬停时整段 URL 画下划线、指针变手形；移开后消失", async (context) => {
    if (skip) return context.skip(skip);
    const gpu = await mount();
    mouseAt(screenOf(gpu), "mousemove", cellPoint(gpu, 8, 4));
    await settle(gpu);
    const underlined = (shot: Shot) =>
      Array.from({ length: GRID.cols }, (_, col) => hasUnderline(cellPixels(shot, GRID, col, 4)));
    // 「https://example.com/a」在第 4 至 24 列。
    const expected = Array.from({ length: GRID.cols }, (_, col) => col >= 4 && col <= 24);
    const right = await snapUntil(gpu, (shot) =>
      underlined(shot).every((on, col) => on === expected[col]),
    );
    expect(underlined(right)).toEqual(expected);
    expect(rootOf(gpu).style.cursor).toBe("pointer");

    mouseAt(screenOf(gpu), "mousemove", cellPoint(gpu, 1, 0));
    await settle(gpu);
    const cleared = await snapUntil(gpu, (shot) => !underlined(shot).some(Boolean));
    expect(underlined(cleared).some(Boolean)).toBe(false);
    expect(rootOf(gpu).style.cursor).toBe("");
  });
});

/** 滚动条竖条（距右边 4px、宽 8px）中线的截图 x。 */
function stripColumn(pane: Pane, width: number) {
  const rect = screenOf(pane).getBoundingClientRect();
  return Math.round(((rect.width - 8) / rect.width) * width);
}

describe("滚动条", () => {
  test("有历史时指针移入出现、移出消失", async (context) => {
    if (skip) return context.skip(skip);
    const gpu = await mount();
    mouseAt(rootOf(gpu), "mouseenter", { x: 0, y: 0 });
    await settle(gpu);
    const strip = (shot: Shot) => columnBrighter(shot, stripColumn(gpu, shot.width), BACKGROUND, 6);
    const shown = (shot: Shot) => strip(shot).filter(Boolean).length > strip(shot).length * 0.9;
    const right = await snapUntil(gpu, shown);
    // 轨道铺满整个高度（比底色亮），竖条以外（左边 12px 处）照旧是底色。
    expect(strip(right).filter(Boolean).length).toBeGreaterThan(strip(right).length * 0.9);
    expect(
      columnBrighter(right, stripColumn(gpu, right.width) - 12, BACKGROUND, 6).some(Boolean),
    ).toBe(false);

    mouseAt(rootOf(gpu), "mouseleave", { x: 0, y: 0 });
    await settle(gpu);
    const hidden = await snapUntil(gpu, (shot) => !strip(shot).some(Boolean));
    expect(strip(hidden).some(Boolean)).toBe(false);
  });

  test("拖动滑块到顶看到最早的历史，拖回底部回到最新；不产生选区或输入", async (context) => {
    if (skip) return context.skip(skip);
    const gpu = await mount();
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
    const top = await snapUntil(gpu, (shot) => ink(cellPixels(shot, GRID, 0, 0)) > INK_PRESENT);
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
  test("回看时视口顶部画历史行、屏幕行下移、不画光标", async (context) => {
    if (skip) return context.skip(skip);
    const gpu = await mount();
    gpu.view.focus();
    gpu.view.scrollTo(4);
    await settle(gpu);
    const inked = (shot: Shot) =>
      Array.from({ length: GRID.rows }, (_, row) =>
        Array.from({ length: GRID.cols }, (_, col) =>
          ink(cellPixels(shot, GRID, col, row)) >= INK_PRESENT ? 1 : 0,
        ).join(""),
      );
    // 回看 4 行：视口是历史 L24–L27 与屏幕下移的 L28、L29，每行三个字；最右两列是回看时出现的滚动条，另看。
    const text = Array.from({ length: GRID.rows }, () => "111".padEnd(GRID.cols - 2, "0"));
    // 离底部 4 行（历史 28 行）：滑块在轨道下段——上三行没有，最后两行有；第 4 行碰不碰得到滑块（最短 20px）
    // 取决于本机等宽字体量出的行高，不断言。
    const thumbAt = (rows: readonly string[]) => rows.map((row) => row.endsWith("11"));
    const lowerTrack = (thumb: readonly boolean[]) =>
      thumb.slice(0, 3).every((on) => !on) && thumb.slice(4).every(Boolean);
    const right = await snapUntil(gpu, (shot) => {
      const rows = inked(shot);
      return (
        rows.every((row, index) => row.slice(0, GRID.cols - 2) === text[index]) &&
        lowerTrack(thumbAt(rows))
      );
    });
    const rows = inked(right);
    expect(rows.map((row) => row.slice(0, GRID.cols - 2))).toEqual(text);
    const thumb = thumbAt(rows);
    expect(thumb.slice(0, 3)).toEqual([false, false, false]);
    expect(thumb.slice(4)).toEqual([true, true]);
    expect(hasColor(cellPixels(right, GRID, CURSOR.col, CURSOR.row), CURSOR_COLOR)).toBe(false);
  });
});

/** 闪烁最多截几张样本；Worker 的闪烁周期是 530ms，样本隔半个周期。 */
const BLINK_SAMPLES = 16;
const BLINK_HALF_PERIOD_MS = 265;

describe("光标", () => {
  test("闪烁：光标格亮暗交替，其余格子不变", async (context) => {
    if (skip) return context.skip(skip);
    const gpu = await mount(true);
    gpu.view.focus();
    await settle(gpu);
    const seen = new Set<string>();
    let reference: Shot | undefined;
    // 闪烁由 Worker 的 530ms 定时器驱动。按样本数而不是截止时间收：负载高、截图慢时每张样本照样算数，
    // 不会因为墙钟先到而只截到一两张。样本之间隔半个闪烁周期，避免总落在同一相位。
    for (let sample = 0; sample < BLINK_SAMPLES && seen.size < 2; sample += 1) {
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
      await new Promise((resolve) => setTimeout(resolve, BLINK_HALF_PERIOD_MS));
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
  test("预编辑串从光标格起画在后面的格子上（宽字符占 2 格），底色是窗格底色，确认后消失", async (context) => {
    if (skip) return context.skip(skip);
    const gpu = await mount();
    gpu.view.focus();
    await compose("中a");
    await settle(gpu);
    // 「中」盖住第 2–3 列，「a」在第 4 列：都有前景色的字形或下划线；第 5 列不受影响。
    const covered = (shot: Shot) =>
      [2, 3, 4, 5].map((col) => hasColor(cellPixels(shot, GRID, col, CURSOR.row), FOREGROUND));
    const right = await snapUntil(gpu, (shot) => covered(shot).join() === "true,true,true,false");
    expect(covered(right)).toEqual([true, true, true, false]);
    for (const col of [2, 3, 4]) {
      const color = ground(cellPixels(right, GRID, col, CURSOR.row));
      expect(distance(color, BACKGROUND), `第 ${col} 列底色`).toBeLessThanOrEqual(GROUND_LIMIT);
    }
    // 已有内容不被推开：第 4 行的链接行照旧。
    expect(ink(cellPixels(right, GRID, 0, 4))).toBeGreaterThan(INK_PRESENT);

    await commit("中a");
    await settle(gpu);
    const lit = (shot: Shot) =>
      [3, 4].map((col) => hasColor(cellPixels(shot, GRID, col, CURSOR.row), FOREGROUND));
    const after = await snapUntil(gpu, (shot) => !lit(shot).some(Boolean));
    expect(lit(after)).toEqual([false, false]);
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
    const gpu = await mount();
    gpu.view.focus();
    await compose("ni");
    await settle(gpu);
    expect(focusedInputRect(gpu)).toEqual(cellRect(gpu, CURSOR.col, CURSOR.row));
  });

  test("选字回车只发出一次确认的文字，回车本身不发出", async (context) => {
    if (skip) return context.skip(skip);
    const gpu = await mount();
    const inputs: { kind: string; data: string }[] = [];
    // 松开按键的 release 事件不带字节（编码器只在程序要求报事件类型时编码），不算。
    gpu.view.on("input", (input) => {
      if (input.key?.action !== "release") inputs.push({ kind: input.kind, data: input.data });
    });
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
