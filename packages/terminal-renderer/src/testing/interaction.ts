// 交互图层验收夹具（SIGO-185）：在两个窗格（现有渲染器 / 新渲染器）上派发同样的鼠标与输入法事件，
// 逐格读截图。坐标只经公开的 cellSize 与上屏元素的位置换算，与 terminal-view 的指针测试夹具同一口径。
/// <reference types="@vitest/browser-playwright" />
// ↑ 引入 provider 类型，让 cdp() 带上 Playwright CDPSession 的 send 签名。
import { cdp, server } from "vitest/browser";

import { nextFrames } from "./panes.ts";
import type { Pane, Pixels } from "./panes.ts";

export type Rgb = readonly [number, number, number];

/** 视图上屏的画面元素（现有渲染器是画布，新渲染器是装画布的容器）：指针事件挂在它上面。 */
export function screenOf(pane: Pane): HTMLElement {
  const screen = pane.host.querySelector("[data-terminal-view]")?.firstElementChild;
  if (!(screen instanceof HTMLElement)) throw new Error("视图里没有画面元素");
  return screen;
}

export function rootOf(pane: Pane): HTMLElement {
  const root = pane.host.querySelector<HTMLElement>("[data-terminal-view]");
  if (!root) throw new Error("视图里没有根元素");
  return root;
}

export interface ClientPoint {
  readonly x: number;
  readonly y: number;
}

/** 格子中心的视口坐标。 */
export function cellPoint(pane: Pane, col: number, row: number): ClientPoint {
  const rect = screenOf(pane).getBoundingClientRect();
  const { width, height } = pane.view.cellSize;
  return { x: rect.left + (col + 0.5) * width, y: rect.top + (row + 0.5) * height };
}

export function mouseAt(
  target: EventTarget,
  type: string,
  point: ClientPoint,
  options: { buttons?: number; detail?: number; metaKey?: boolean } = {},
): void {
  target.dispatchEvent(
    new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      clientX: point.x,
      clientY: point.y,
      button: 0,
      buttons: options.buttons ?? (type === "mousedown" ? 1 : 0),
      detail: options.detail ?? 1,
      metaKey: options.metaKey ?? false,
    }),
  );
}

/** 从格子拖到格子（按下、移动、松开）。 */
export function drag(pane: Pane, from: [number, number], to: [number, number]): void {
  mouseAt(screenOf(pane), "mousedown", cellPoint(pane, ...from));
  mouseAt(document, "mousemove", cellPoint(pane, ...to), { buttons: 1 });
  mouseAt(document, "mouseup", cellPoint(pane, ...to));
}

/** 让视图把这一轮状态推出去，再等两边都画完（新渲染器等 GPU 做完）。 */
export async function settle(...panes: Pane[]): Promise<void> {
  await nextFrames(2);
  for (const pane of panes) await pane.settle();
}

function pixel(image: Pixels, x: number, y: number): Rgb {
  const at = (y * image.width + x) * 4;
  return [image.data[at] ?? 0, image.data[at + 1] ?? 0, image.data[at + 2] ?? 0];
}

export function distance(a: Rgb, b: Rgb): number {
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}

export function hexToRgb(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

/** 截图里某一格的全部像素（截图按上屏元素裁好，格子按网格均分）。 */
export function cellPixels(
  image: Pixels,
  grid: { cols: number; rows: number },
  col: number,
  row: number,
): Rgb[] {
  const cellWidth = image.width / grid.cols;
  const cellHeight = image.height / grid.rows;
  const x0 = Math.round(col * cellWidth);
  const y0 = Math.round(row * cellHeight);
  const x1 = Math.round((col + 1) * cellWidth);
  const y1 = Math.round((row + 1) * cellHeight);
  const pixels: Rgb[] = [];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) pixels.push(pixel(image, x, y));
  return pixels;
}

/** 格内出现最多的像素色（底色）。 */
export function ground(pixels: readonly Rgb[]): Rgb {
  const counts = new Map<number, number>();
  let best = 0;
  let bestCount = 0;
  for (const [r, g, b] of pixels) {
    const key = (r << 16) | (g << 8) | b;
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    if (count > bestCount) {
      best = key;
      bestCount = count;
    }
  }
  return [(best >> 16) & 0xff, (best >> 8) & 0xff, best & 0xff];
}

/** 整张截图逐格比底色，返回底色差超过 `limit` 的格子。 */
export function groundOffenders(
  left: Pixels,
  right: Pixels,
  grid: { cols: number; rows: number },
  limit: number,
): string[] {
  const offenders: string[] = [];
  for (let row = 0; row < grid.rows; row++) {
    for (let col = 0; col < grid.cols; col++) {
      const a = ground(cellPixels(left, grid, col, row));
      const b = ground(cellPixels(right, grid, col, row));
      const gap = distance(a, b);
      if (gap > limit) offenders.push(`(${col},${row}) 底色 ${a.join(",")} ≠ ${b.join(",")}`);
    }
  }
  return offenders;
}

/** 某一竖列（截图内的设备像素 x）自上而下亮于 `background` 的像素。 */
export function columnBrighter(image: Pixels, x: number, background: Rgb, by: number): boolean[] {
  const rows: boolean[] = [];
  for (let y = 0; y < image.height; y++) rows.push(pixel(image, x, y)[0] > background[0] + by);
  return rows;
}

// ── 输入法：Chromium 走 CDP 真实组合，WebKit 按 Safari 的事件顺序派发合成事件（同 terminal-view 的夹具）。

export const isChromium: boolean = server.browser === "chromium";

function focusedInput(): HTMLElement {
  const target = document.activeElement;
  if (!(target instanceof HTMLElement)) throw new Error("没有聚焦的输入元素");
  return target;
}

function dispatchComposition(type: string, data: string) {
  focusedInput().dispatchEvent(new CompositionEvent(type, { bubbles: true, data }));
}

function dispatchInput(inputType: string, data: string | null, isComposing: boolean) {
  focusedInput().dispatchEvent(
    new InputEvent("input", { bubbles: true, composed: true, inputType, data, isComposing }),
  );
}

function dispatchKey(key: string, keyCode: number, isComposing: boolean) {
  focusedInput().dispatchEvent(
    new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key,
      code: key === "Process" ? "KeyN" : key,
      keyCode,
      isComposing,
    }),
  );
}

let composing = false;

export async function compose(text: string): Promise<void> {
  if (isChromium) {
    await cdp().send("Input.imeSetComposition", {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });
    return;
  }
  dispatchKey("Process", 229, composing);
  if (!composing) {
    composing = true;
    dispatchComposition("compositionstart", "");
  }
  dispatchComposition("compositionupdate", text);
  dispatchInput("insertCompositionText", text, true);
}

/** 选字确认；WebKit 下回车的 keydown 晚于 compositionend 到达（keyCode 229，isComposing=false）。 */
export async function commit(text: string): Promise<void> {
  if (isChromium) {
    await cdp().send("Input.insertText", { text });
    return;
  }
  dispatchComposition("compositionupdate", text);
  dispatchInput("insertCompositionText", text, true);
  composing = false;
  dispatchComposition("compositionend", text);
  dispatchKey("Enter", 229, false);
}

export function resetIme(): void {
  composing = false;
}
