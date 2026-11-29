// 接缝 A 测试夹具：只经公开接口挂载视图；读画面时取宿主里的 canvas 像素。
import { loadTerminalEngine, mountTerminalView } from "../index.ts";
import type { TerminalInput, TerminalView, TerminalViewOptions } from "../index.ts";

/** 测试用主题：背景、前景与红色彼此远离，像素判断不含糊。 */
export const TEST_THEME = {
  background: "#101010",
  foreground: "#f0f0f0",
  cursor: "#f0f0f0",
  red: "#ff0000",
} as const;

export interface Mounted {
  host: HTMLElement;
  view: TerminalView;
  /** 输入事件的 `kind` 与 `data`（去掉随时间变化的 `at`，便于按字面量比较）。 */
  inputs: TerminalInput[];
  /** 原样记录的输入事件（含 `at`）。 */
  rawInputs: TerminalInput[];
  cleanup(): void;
}

export async function mountForTest(
  options: Partial<Omit<TerminalViewOptions, "engine">> = {},
): Promise<Mounted> {
  const engine = await loadTerminalEngine();
  const host = document.createElement("div");
  document.body.append(host);
  const view = mountTerminalView(host, {
    engine,
    cols: 20,
    rows: 5,
    appearance: { fontFamily: "monospace", fontSize: 16, theme: TEST_THEME },
    ...options,
  });
  const inputs: TerminalInput[] = [];
  const rawInputs: TerminalInput[] = [];
  view.on("input", (input) => {
    rawInputs.push(input);
    inputs.push({ kind: input.kind, data: input.data });
  });
  return {
    host,
    view,
    inputs,
    rawInputs,
    cleanup() {
      view.dispose();
      host.remove();
    },
  };
}

export function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** 某个格子（CSS 像素矩形）里的全部像素，按设备像素读。 */
export function cellPixels(host: HTMLElement, view: TerminalView, col: number, row: number): Rgb[] {
  const canvas = host.querySelector("canvas");
  if (!canvas) throw new Error("视图里没有 canvas");
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas 取不到 2d 上下文");
  const scale = canvas.width / canvas.getBoundingClientRect().width;
  const { width, height } = view.cellSize;
  const image = context.getImageData(
    Math.round(col * width * scale),
    Math.round(row * height * scale),
    Math.max(1, Math.floor(width * scale)),
    Math.max(1, Math.floor(height * scale)),
  );
  const pixels: Rgb[] = [];
  for (let index = 0; index < image.data.length; index += 4) {
    pixels.push({
      r: image.data[index] ?? 0,
      g: image.data[index + 1] ?? 0,
      b: image.data[index + 2] ?? 0,
    });
  }
  return pixels;
}

export function hexToRgb(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16);
  return { r: (value >> 16) & 0xff, g: (value >> 8) & 0xff, b: value & 0xff };
}

function near(a: Rgb, b: Rgb, tolerance: number): boolean {
  return (
    Math.abs(a.r - b.r) <= tolerance &&
    Math.abs(a.g - b.g) <= tolerance &&
    Math.abs(a.b - b.b) <= tolerance
  );
}

/** 格子里有没有接近某颜色的像素（抗锯齿边缘会混色，所以只要有一部分像素足够接近）。 */
export function cellHasColor(
  host: HTMLElement,
  view: TerminalView,
  col: number,
  row: number,
  hex: string,
): boolean {
  const target = hexToRgb(hex);
  return cellPixels(host, view, col, row).some((pixel) => near(pixel, target, 40));
}

/** 格子是否只有背景色（没有字形）。 */
export function cellIsBlank(
  host: HTMLElement,
  view: TerminalView,
  col: number,
  row: number,
): boolean {
  const background = hexToRgb(TEST_THEME.background);
  return cellPixels(host, view, col, row).every((pixel) => near(pixel, background, 8));
}
