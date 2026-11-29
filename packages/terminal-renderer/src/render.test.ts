// 验收：探针画面（ASCII、16 色、256 色、真彩色、样式、光标三种形状与失焦空心框）按固定期望逐格读上屏像素。
// SIGO-187 删掉旧渲染器后不再并排比较：底色期望来自测试主题（PROBE_THEME）与 xterm 256 色定义，字色期望
// 来自主题调色板，光标期望来自主题光标色。颜色规则沿用旧行为：纯黑底（调色板 0 / 256 色 16）露出窗格底色，
// 反显的默认色换成「前景作底」（color.rs）。
import { afterEach, beforeAll, describe, expect, test } from "vitest";
import { page } from "vitest/browser";

import {
  COLS,
  GROUND_LIMIT,
  INK_PRESENT,
  ROWS,
  distance,
  probeScreen,
  readCell,
} from "./testing/cells.ts";
import type { CellReading, Rgb } from "./testing/cells.ts";
import {
  PROBE_FONT,
  PROBE_THEME,
  mountPane,
  prerequisites,
  record,
  shoot,
} from "./testing/panes.ts";
import type { Pane, Pixels } from "./testing/panes.ts";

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

function hex(value: string): Rgb {
  const n = Number.parseInt(value.slice(1), 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

const BACKGROUND = hex(PROBE_THEME.background);
const FOREGROUND = hex(PROBE_THEME.foreground);
const CURSOR = hex(PROBE_THEME.cursor);
const PALETTE = [
  PROBE_THEME.black,
  PROBE_THEME.red,
  PROBE_THEME.green,
  PROBE_THEME.yellow,
  PROBE_THEME.blue,
  PROBE_THEME.magenta,
  PROBE_THEME.cyan,
  PROBE_THEME.white,
  PROBE_THEME.brightBlack,
  PROBE_THEME.brightRed,
  PROBE_THEME.brightGreen,
  PROBE_THEME.brightYellow,
  PROBE_THEME.brightBlue,
  PROBE_THEME.brightMagenta,
  PROBE_THEME.brightCyan,
  PROBE_THEME.brightWhite,
].map(hex);

/** xterm 256 色：16–231 是 6×6×6 色立方（0, 95, 135, 175, 215, 255），232–255 是灰阶 8 + 10n。 */
function xterm256(index: number): Rgb {
  if (index >= 232) {
    const level = 8 + (index - 232) * 10;
    return [level, level, level];
  }
  const levels = [0, 95, 135, 175, 215, 255];
  const cube = index - 16;
  return [
    levels[Math.floor(cube / 36)] ?? 0,
    levels[Math.floor(cube / 6) % 6] ?? 0,
    levels[cube % 6] ?? 0,
  ];
}

/** 纯黑底露出窗格底色（与旧渲染器一致的颜色规则）。 */
function shown(color: Rgb): Rgb {
  return color[0] === 0 && color[1] === 0 && color[2] === 0 ? BACKGROUND : color;
}

/** 底色期望：(列, 行) → 颜色；没列出的格子不比底色。 */
function expectedGrounds(): Map<string, Rgb> {
  const grounds = new Map<string, Rgb>();
  for (let col = 0; col < COLS; col += 1) grounds.set(`${col},0`, BACKGROUND);
  // 第 2 行：16 色底，每色两格（序号与空格）。
  for (let index = 0; index < 16; index += 1) {
    const color = shown(PALETTE[index] ?? BACKGROUND);
    grounds.set(`${index * 2},2`, color);
    grounds.set(`${index * 2 + 1},2`, color);
  }
  // 第 4 行：256 色底；第 6 行：真彩色底（255−r, 64, r）。
  for (let col = 0; col < COLS; col += 1) {
    const index = col < 40 ? 16 + col * 5 : 232 + (col - 40) * 3;
    grounds.set(`${col},4`, shown(xterm256(index)));
    const r = Math.round((col / (COLS - 1)) * 255);
    grounds.set(`${col},6`, [255 - r, 64, r]);
  }
  // 第 7 行：「inverse」（第 25–31 列）默认色反显 → 前景作底；「red」（第 39–41 列）反显红字 → 红底。
  for (let col = 25; col <= 31; col += 1) grounds.set(`${col},7`, FOREGROUND);
  for (let col = 39; col <= 41; col += 1) grounds.set(`${col},7`, PALETTE[1] ?? BACKGROUND);
  // 空行底色。
  for (let col = 0; col < COLS; col += 1) {
    grounds.set(`${col},8`, BACKGROUND);
    grounds.set(`${col},10`, BACKGROUND);
    grounds.set(`${col},11`, BACKGROUND);
  }
  return grounds;
}

/** 光标位置：最后一行「$ cursor here」之后。 */
const CURSOR_AT = { col: 13, row: 9 } as const;

function read(image: Pixels, col: number, row: number): CellReading {
  const cellWidth = image.width / COLS;
  const cellHeight = image.height / ROWS;
  return readCell(
    image,
    Math.round(col * cellWidth),
    Math.round(row * cellHeight),
    Math.round((col + 1) * cellWidth),
    Math.round((row + 1) * cellHeight),
  );
}

async function mountProbe(cursorStyle: "block" | "bar" | "underline", focused: boolean) {
  const pane = await mountPane({
    cols: COLS,
    rows: ROWS,
    appearance: {
      fontFamily: PROBE_FONT,
      fontSize: 16,
      cursorBlink: false,
      cursorStyle,
      theme: PROBE_THEME,
    },
  });
  panes.push(pane);
  for (const frame of frames) pane.push(frame);
  await pane.settle();
  if (focused) {
    pane.view.focus();
    await pane.settle();
  }
  const canvas = pane.host.querySelector("canvas");
  if (!canvas) throw new Error("视图里没有画布");
  // Playwright WebKit：新建的 WebGPU 画布在页面第一次截图里恒为白，先空截一张。
  await shoot(canvas);
  return shoot(canvas);
}

/** 不合期望的格子（底色差、字色差）。 */
function offenders(image: Pixels): string[] {
  const out: string[] = [];
  for (const [key, color] of expectedGrounds()) {
    const [col = 0, row = 0] = key.split(",").map(Number);
    if (col === CURSOR_AT.col && row === CURSOR_AT.row) continue;
    const ground = read(image, col, row).ground;
    if (distance(ground, color) > GROUND_LIMIT)
      out.push(`(${col},${row}) 底色 ${ground.join(",")}，应为 ${color.join(",")}`);
  }
  // 第 0 行：ASCII 文字都有前景色的墨（空格除外）。
  const ascii = "ASCII The quick brown fox 0123456789 ~!@#$%^&*()";
  for (let col = 0; col < ascii.length; col += 1) {
    const cell = read(image, col, 0);
    const blank = ascii[col] === " ";
    if (blank && cell.farthest >= INK_PRESENT) out.push(`(${col},0) 空格有墨`);
    if (!blank && (!cell.ink || distance(cell.ink, FOREGROUND) > 48))
      out.push(`(${col},0) 字色 ${cell.ink?.map(Math.round).join(",") ?? "无墨"}`);
  }
  // 第 1 行：16 色字「Aa」，墨色接近调色板（黑字在深底上没有墨，跳过）。
  for (let index = 1; index < 16; index += 1) {
    const expected = PALETTE[index] ?? FOREGROUND;
    for (const col of [index * 2, index * 2 + 1]) {
      const cell = read(image, col, 1);
      if (!cell.ink || distance(cell.ink, expected) > 48)
        out.push(
          `(${col},1) 字色 ${cell.ink?.map(Math.round).join(",") ?? "无墨"}，应近 ${expected.join(",")}`,
        );
    }
  }
  return out;
}

describe("探针画面按固定期望", () => {
  test("失焦：文字、16/256/真彩色、样式逐格合期望，光标是空心框", async (context) => {
    if (skip) return context.skip(skip);
    const image = await mountProbe("block", false);
    expect(offenders(image)).toEqual([]);
    const cursor = read(image, CURSOR_AT.col, CURSOR_AT.row);
    expect(distance(cursor.ground, BACKGROUND), "空心框里面是底色").toBeLessThanOrEqual(
      GROUND_LIMIT,
    );
    expect(cursor.ink && distance(cursor.ink, CURSOR), "空心框是光标色").toBeLessThanOrEqual(48);
  });

  test("聚焦：实心块光标铺光标色", async (context) => {
    if (skip) return context.skip(skip);
    const image = await mountProbe("block", true);
    expect(offenders(image)).toEqual([]);
    const cursor = read(image, CURSOR_AT.col, CURSOR_AT.row);
    expect(distance(cursor.ground, CURSOR)).toBeLessThanOrEqual(GROUND_LIMIT);
  });

  for (const style of ["bar", "underline"] as const) {
    test(`聚焦：${style} 光标只画一条光标色，格子底色不变`, async (context) => {
      if (skip) return context.skip(skip);
      const image = await mountProbe(style, true);
      expect(offenders(image)).toEqual([]);
      const cursor = read(image, CURSOR_AT.col, CURSOR_AT.row);
      expect(distance(cursor.ground, BACKGROUND)).toBeLessThanOrEqual(GROUND_LIMIT);
      expect(cursor.ink && distance(cursor.ink, CURSOR)).toBeLessThanOrEqual(48);
    });
  }
});
