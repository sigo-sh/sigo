// 验收（SIGO-286）：单画布——几个窗格画在同一块画布、同一个 GPU 上下文上，各在 layout 给的裁剪区里；layout 之外
// 的窗格不画，画布在窗格之外透明（露出页面）；换一份 layout 窗格就挪过去。渲染模块只在主线程提交（ADR-0028），
// WebGPU 与强制 WebGL2 回退同一套断言。屏幕由 @sigo/terminal-vt 的 ScreenWriter 按公开格式手写发布（同 screen.test）；
// 画上的文字读渲染器，位置与颜色读整页截图的像素。
import { ScreenWriter, type PackedFrame } from "@sigo/terminal-vt/screen";
import { afterEach, beforeAll, describe, expect, test } from "vitest";
import { page } from "vitest/browser";

import type { TerminalRendererHost, TerminalRendererLook } from "./client.ts";
import {
  createTestHost,
  loadProbeFonts,
  PROBE_FONT,
  prerequisites,
  shoot,
} from "./testing/panes.ts";
import type { Pixels } from "./testing/panes.ts";

let skip: string | undefined;
const cleanups: (() => void)[] = [];

beforeAll(async () => {
  await page.viewport(800, 400);
  skip = await prerequisites();
  await loadProbeFonts();
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0).toReversed()) cleanup();
});

const COLS = 8;
const ROWS = 2;
const CELL = { width: 10, height: 20 };

function frame(lines: readonly string[]): PackedFrame {
  const cells = new Uint32Array(COLS * ROWS * 4);
  lines.forEach((line, y) => {
    for (let x = 0; x < line.length && x < COLS; x += 1)
      cells[(y * COLS + x) * 4] = line.codePointAt(x) ?? 0;
  });
  const info = new Uint32Array(32);
  info[0] = COLS;
  info[1] = ROWS;
  return {
    cols: COLS,
    rows: ROWS,
    info,
    cells,
    extras: new Uint32Array(ROWS * 256),
    dirty: new Uint8Array(ROWS).fill(1),
  };
}

function look(background: number): TerminalRendererLook {
  return {
    cols: COLS,
    rows: ROWS,
    cellWidth: CELL.width,
    cellHeight: CELL.height,
    baseline: 15,
    dpr: window.devicePixelRatio || 1,
    fontFamily: PROBE_FONT,
    fontSize: 15,
    foreground: 0xe8e8e8,
    background,
    cursor: 0xffcc00,
    palette: Array.from({ length: 16 }, () => 0),
    cursorStyle: "block",
    focused: false,
    cursorBlink: false,
    selectionBackground: 0x334455,
    selectionForeground: 0xffffff,
  };
}

const RED = 0x802020;
/** 等画面上屏的最长时间。 */
const PAINT = { timeout: 5000 } as const;
const BLUE = 0x203080;

function host(backend: "auto" | "webgl2"): TerminalRendererHost {
  const created = createTestHost(backend);
  cleanups.push(() => created.dispose());
  return created;
}

function rgbAt(image: Pixels, x: number, y: number, container: Element) {
  const scale = image.width / container.getBoundingClientRect().width;
  const at = (Math.round(y * scale) * image.width + Math.round(x * scale)) * 4;
  return (
    ((image.data[at] ?? 0) << 16) | ((image.data[at + 1] ?? 0) << 8) | (image.data[at + 2] ?? 0)
  );
}

/** 区域里与底色差得明显的像素数（字迹）。 */
function ink(
  image: Pixels,
  box: { x: number; y: number; width: number; height: number },
  container: Element,
  background: number,
) {
  let count = 0;
  for (let y = box.y; y < box.y + box.height; y += 1)
    for (let x = box.x; x < box.x + box.width; x += 1)
      if (!near(rgbAt(image, x, y, container), background)) count += 1;
  return count;
}

function near(actual: number, expected: number) {
  const channels = (value: number) => [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  const a = channels(actual);
  return channels(expected).every((value, index) => Math.abs(value - (a[index] ?? 0)) <= 3);
}

async function mountSurface(backend: "auto" | "webgl2") {
  const gpu = host(backend);
  const container = document.createElement("div");
  Object.assign(container.style, {
    position: "fixed",
    left: "0",
    top: "0",
    width: "600px",
    height: "300px",
    background: "#ffffff",
  });
  document.body.append(container);
  cleanups.push(() => container.remove());
  const surface = gpu.createSurface();
  cleanups.push(() => surface.dispose());
  surface.attach(container);
  const panes = [RED, BLUE].map((background, index) => {
    const slot = document.createElement("div");
    container.append(slot);
    const renderer = surface.createRenderer({ report: true });
    cleanups.push(() => renderer.dispose());
    renderer.attach(slot);
    renderer.configure(look(background));
    const writer = new ScreenWriter(COLS, ROWS);
    writer.publish(frame([index ? "pane B" : "pane A", "single"]), "");
    renderer.attachScreen(writer.buffer);
    return { renderer, writer };
  });
  const [a, b] = panes;
  if (!a || !b) throw new Error("缺窗格");
  return { gpu, surface, container, a, b };
}

const CONFIGS = [{ backend: "auto" }, { backend: "webgl2" }] as const;

/** 数画布提交：WebGPU 数 `queue.submit`，WebGL2 数绘制调用。 */
function countDraws() {
  const counter = { count: 0, restore: () => undefined as void };
  const restores: (() => void)[] = [];
  const wrap = (proto: object | undefined, name: string) => {
    if (!proto) return;
    const original = Reflect.get(proto, name) as unknown;
    if (typeof original !== "function") return;
    Reflect.set(proto, name, function (this: unknown, ...args: unknown[]) {
      counter.count += 1;
      return Reflect.apply(original, this, args);
    });
    restores.push(() => Reflect.set(proto, name, original));
  };
  wrap(globalThis.GPUQueue?.prototype, "submit");
  for (const name of ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced"])
    wrap(globalThis.WebGL2RenderingContext?.prototype, name);
  counter.restore = () => {
    for (const restore of restores) restore();
  };
  return counter;
}

test("渲染宿主在主线程提交：开单画布、开窗格都不起 Worker（SIGO-282 A8）", async (context) => {
  if (skip) return context.skip(skip);
  const Original = globalThis.Worker;
  let started = 0;
  globalThis.Worker = class extends Original {
    constructor(...args: ConstructorParameters<typeof Worker>) {
      super(...args);
      started += 1;
    }
  };
  try {
    const gpu = createTestHost("auto");
    cleanups.push(() => gpu.dispose());
    const container = document.createElement("div");
    document.body.append(container);
    cleanups.push(() => container.remove());
    const surface = gpu.createSurface();
    cleanups.push(() => surface.dispose());
    surface.attach(container);
    const renderer = surface.createRenderer();
    cleanups.push(() => renderer.dispose());
    renderer.attach(container);
    renderer.configure(look(RED));
    surface.layout({ width: 200, height: 100, panes: [] });
    expect(await renderer.status).toEqual({ kind: "ready" });
  } finally {
    globalThis.Worker = Original;
  }
  expect(started).toBe(0);
});

describe.each(CONFIGS)("单画布（$backend）", ({ backend }) => {
  test("两个窗格画在同一块画布的各自裁剪区，窗格之外透明；layout 之外的窗格不画，换 layout 即挪过去", async (context) => {
    if (skip) return context.skip(skip);
    const { gpu, surface, container, a, b } = await mountSurface(backend);
    const clipA = { x: 20, y: 20, width: 200, height: 100 };
    const clipB = { x: 300, y: 20, width: 200, height: 100 };
    const origin = { x: 8, y: 8 };
    let seq = surface.layout({
      width: 600,
      height: 300,
      panes: [
        { renderer: a.renderer, clip: clipA, origin },
        { renderer: b.renderer, clip: clipB, origin },
      ],
    });
    // 整个文件和别的浏览器测试一起跑时，WebKit 建画面、上屏都可能慢过默认的 1 秒。
    await expect.poll(() => a.renderer.readText(), PAINT).toBe("pane A\nsingle");
    await expect.poll(() => b.renderer.readText(), PAINT).toBe("pane B\nsingle");
    await surface.whenPresented(seq);
    expect(await gpu.backend).toMatch(backend === "auto" ? /^(webgpu|webgl2)$/ : /^webgl2$/);
    // 只有一块画布：两个窗格的容器里只是透明占位。
    expect(container.querySelectorAll("canvas[data-terminal-surface]")).toHaveLength(1);

    // WebKit：GPU 做完后何时上屏不定（新画布第一次截图常是空的）：等到画面上屏再断言。
    await expect
      .poll(async () => near(rgbAt(await shoot(container), 210, 110, container), RED), PAINT)
      .toBe(true);
    let shot = await shoot(container);
    // 裁剪区右下角（格子之外的留白）是窗格底色；两个窗格之间、裁剪区之外是页面白底。
    expect(near(rgbAt(shot, 210, 110, container), RED)).toBe(true);
    expect(near(rgbAt(shot, 490, 110, container), BLUE)).toBe(true);
    expect(near(rgbAt(shot, 260, 60, container), 0xffffff)).toBe(true);
    expect(near(rgbAt(shot, 210, 150, container), 0xffffff)).toBe(true);
    // 字确实画上了：A 第一行文字所在的格子（原点之后 6 格 × 1 行）里有不是底色的字迹。
    expect(ink(shot, { x: 28, y: 28, width: 60, height: 20 }, container, RED)).toBeGreaterThan(20);
    expect(ink(shot, { x: 308, y: 28, width: 60, height: 20 }, container, BLUE)).toBeGreaterThan(
      20,
    );

    // 只画 B，且挪到左下：A 原来的位置露出白底。
    seq = surface.layout({
      width: 600,
      height: 300,
      panes: [{ renderer: b.renderer, clip: { x: 20, y: 160, width: 200, height: 100 }, origin }],
    });
    await surface.whenPresented(seq);
    shot = await shoot(container);
    expect(near(rgbAt(shot, 210, 110, container), 0xffffff)).toBe(true);
    expect(near(rgbAt(shot, 490, 110, container), 0xffffff)).toBe(true);
    expect(near(rgbAt(shot, 210, 250, container), BLUE)).toBe(true);

    // 不在 layout 里的窗格照常收内容：再发布一帧，读到的是新文字。画上的窗格都没变，画布不重画、不提交
    // （SIGO-296：后台刷屏的终端每帧都有新行，整块画布跟着重画、上屏）。
    const draws = countDraws();
    try {
      a.writer.publish(frame(["pane A2", "hidden"]), "");
      await expect.poll(() => a.renderer.readText()).toBe("pane A2\nhidden");
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 50)));
      expect(draws.count).toBe(0);
      // 画着的窗格有新内容时照常重画。
      b.writer.publish(frame(["pane B2", "shown"]), "");
      await expect.poll(() => b.renderer.readText()).toBe("pane B2\nshown");
      expect(draws.count).toBeGreaterThan(0);
    } finally {
      draws.restore();
    }
  });

  test("单画布部分脏窗格更新、布局互换与越界裁切无残影错位，且画布按容器步进不按整屏过量分配", async (context) => {
    if (skip) return context.skip(skip);
    const { surface, container, a, b } = await mountSurface(backend);
    const clipA = { x: 20, y: 20, width: 200, height: 100 };
    const clipB = { x: 300, y: 20, width: 200, height: 100 };
    const origin = { x: 8, y: 8 };
    let seq = surface.layout({
      width: 600,
      height: 300,
      panes: [
        { renderer: a.renderer, clip: clipA, origin },
        { renderer: b.renderer, clip: clipB, origin },
      ],
    });
    await surface.whenPresented(seq);
    await expect
      .poll(async () => near(rgbAt(await shoot(container), 210, 110, container), RED), PAINT)
      .toBe(true);

    // 600×300 容器按 256 CSS 像素步进取整到 768×512，不再按 window.screen 过量分配。
    const canvas = container.querySelector<HTMLCanvasElement>("canvas[data-terminal-surface]");
    expect(canvas?.style.width).toBe("768px");
    expect(canvas?.style.height).toBe("512px");

    // 同 256 步进内调整容器尺寸不换画布。
    seq = surface.layout({
      width: 640,
      height: 320,
      panes: [
        { renderer: a.renderer, clip: clipA, origin },
        { renderer: b.renderer, clip: clipB, origin },
      ],
    });
    await surface.whenPresented(seq);
    expect(container.querySelector("canvas[data-terminal-surface]")).toBe(canvas);

    // 只更新 A 的文字，B 完全未脏：A 更新、B 完好无黑块残影、窗格之间仍透明露白底。
    a.writer.publish(frame(["AAAAAAAA", "BBBBBBBB"]), "");
    await expect.poll(() => a.renderer.readText(), PAINT).toBe("AAAAAAAA\nBBBBBBBB");
    await a.renderer.whenRendered(AbortSignal.timeout(5000));
    let shot = await shoot(container);
    expect(near(rgbAt(shot, 210, 110, container), RED)).toBe(true);
    expect(near(rgbAt(shot, 490, 110, container), BLUE)).toBe(true);
    expect(near(rgbAt(shot, 260, 60, container), 0xffffff)).toBe(true);
    expect(ink(shot, { x: 28, y: 28, width: 80, height: 40 }, container, RED)).toBeGreaterThan(40);
    expect(ink(shot, { x: 308, y: 28, width: 60, height: 20 }, container, BLUE)).toBeGreaterThan(
      20,
    );

    // 互换 A、B 位置，并将 A 轻微越界裁切，验证旧位置无残影、新位置清晰无错位。
    seq = surface.layout({
      width: 600,
      height: 300,
      panes: [
        { renderer: b.renderer, clip: { x: 20, y: 150, width: 200, height: 100 }, origin },
        { renderer: a.renderer, clip: { x: -10, y: 20, width: 120, height: 100 }, origin },
      ],
    });
    await surface.whenPresented(seq);
    shot = await shoot(container);
    // 原右侧 B 位置应完全恢复页面白底，无残影。
    expect(near(rgbAt(shot, 400, 70, container), 0xffffff)).toBe(true);
    // 新左下 B 位置为蓝底且有字迹。
    expect(near(rgbAt(shot, 210, 240, container), BLUE)).toBe(true);
    expect(ink(shot, { x: 28, y: 158, width: 60, height: 20 }, container, BLUE)).toBeGreaterThan(
      20,
    );
    // 越界裁切的 A 在 x=0..110 内为红底，x=130 外恢复白底。
    expect(near(rgbAt(shot, 100, 110, container), RED)).toBe(true);
    expect(near(rgbAt(shot, 130, 110, container), 0xffffff)).toBe(true);
  });
});
