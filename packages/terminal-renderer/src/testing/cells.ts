// 逐格比较两张截图（SIGO-182 起 render.test 用，SIGO-187 抽出来给多窗格与 WebGL2 回退共用）：底色、墨色与整格
// 平均色，门槛与依据见各常量。探针画面覆盖 ASCII、16 / 256 / 真彩色、样式与光标。
import { expect } from "vitest";

import type { Pixels } from "./panes.ts";

export const COLS = 48;
export const ROWS = 12;
const ESC = "\x1b[";

export function probeScreen(): string {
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

export type Rgb = readonly [number, number, number];

function pixel(image: Pixels, x: number, y: number): Rgb {
  const at = (y * image.width + x) * 4;
  return [image.data[at] ?? 0, image.data[at + 1] ?? 0, image.data[at + 2] ?? 0];
}

export function distance(a: Rgb, b: Rgb): number {
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}

export interface CellReading {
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

export function readCell(
  image: Pixels,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): CellReading {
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
 * - 底色（格内出现最多的像素色）：16 / 256 / 真彩色底、反显、默认底露出表面、实心光标色。
 * - 「浓墨」平均色（字色）与整格平均色（字形粗细）。SIGO-184 起新渲染器的字形由 Rust 字体栈光栅，与浏览器
 *   无关，Chromium 与 WebKit 用同一套门槛（SIGO-182 时 WebKit 的 Worker 画布关不掉 CoreText 加粗，只比底色）。
 *   swash 与浏览器 Canvas 2D 是两套光栅器，细横笔（如 T 的横）的抗锯齿分布不同，墨色门槛相应放宽。
 */
export interface CellComparison {
  readonly worstMean: number;
  readonly worstGround: number;
  readonly worstInk: number;
  readonly offenders: string[];
}

export function compareCells(
  left: Pixels,
  right: Pixels,
  cols: number = COLS,
  rows: number = ROWS,
): CellComparison {
  expect([right.width, right.height], "两边画布像素尺寸应相同").toEqual([left.width, left.height]);
  const cellWidth = left.width / cols;
  const cellHeight = left.height / rows;
  let worstMean = 0;
  let worstGround = 0;
  let worstInk = 0;
  const offenders: string[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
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
      if (ground > GROUND_LIMIT || ink > INK_LIMIT || mean > MEAN_LIMIT) {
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
export const GROUND_LIMIT = 2;
/**
 * 墨色差上限：浓墨像素平均色，抗锯齿边缘被 60% 门槛筛掉。两套光栅器在细横笔上实测最大差 29（T 的横笔），
 * 同色字其余都在个位数；字色画错是几十上百（256 色立方错一级是 40 起，且整片格子一起错）。
 */
const INK_LIMIT = 36;
/** 有墨的门槛：格内最远像素离底色不到这个数就当空白格。 */
export const INK_PRESENT = 48;
/** 浓墨：一边到了这个数而另一边几乎没有墨，就是一边漏画（或多画）了字。 */
const INK_STRONG = 96;
/** 整格平均色差上限：字形粗细一致时两边几乎相同（实测最大 2）。 */
const MEAN_LIMIT = 6;
