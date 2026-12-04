// Acceptance (SIGO-286): single surface -- multiple panes render onto the same canvas and GPU context, each inside the
// clip rect given by layout; panes omitted from layout are not drawn, and the canvas is transparent outside panes
// (exposing the page); updating layout moves panes immediately. The renderer submits only on the main thread (ADR-0028),
// and WebGPU shares the exact same assertions as the forced WebGL2 fallback. Screens are manually published via
// @sigo/terminal-vt's ScreenWriter public format (as in screen.test); text is read from the renderer, while positions
// and colors are checked from full-page screenshot pixels.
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

/** Number of pixels in the region differing noticeably from background (ink). */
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

/** Count canvas submissions: `queue.submit` for WebGPU, draw calls for WebGL2. */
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
    // When this whole file runs alongside other browser tests, WebKit surface creation and presentation can exceed the default 1s timeout.
    await expect.poll(() => a.renderer.readText()).toBe("pane A\nsingle");
    await expect.poll(() => b.renderer.readText()).toBe("pane B\nsingle");
    await surface.whenPresented(seq);
    expect(await gpu.backend).toMatch(backend === "auto" ? /^(webgpu|webgl2)$/ : /^webgl2$/);
    // Single canvas only: the two pane containers hold transparent placeholders.
    expect(container.querySelectorAll("canvas[data-terminal-surface]")).toHaveLength(1);

    // WebKit: timing of when a canvas appears on screen after GPU completion is non-deterministic (first shot of a new canvas is often blank); poll until visible.
    await expect
      .poll(async () => near(rgbAt(await shoot(container), 210, 110, container), RED))
      .toBe(true);
    let shot = await shoot(container);
    // Bottom-right corner of clip (padding outside cells) shows pane background; between panes and outside clips shows page white.
    expect(near(rgbAt(shot, 210, 110, container), RED)).toBe(true);
    expect(near(rgbAt(shot, 490, 110, container), BLUE)).toBe(true);
    expect(near(rgbAt(shot, 260, 60, container), 0xffffff)).toBe(true);
    expect(near(rgbAt(shot, 210, 150, container), 0xffffff)).toBe(true);
    // Glyphs actually rendered: non-background ink appears in row 1's cell region (6 cols x 1 row from origin).
    expect(ink(shot, { x: 28, y: 28, width: 60, height: 20 }, container, RED)).toBeGreaterThan(20);
    expect(ink(shot, { x: 308, y: 28, width: 60, height: 20 }, container, BLUE)).toBeGreaterThan(
      20,
    );

    // Render only B, moved to bottom-left: A's previous position exposes page white.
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

    // Panes outside layout still receive content: publish a frame and read back the updated text. Since visible panes
    // did not change, the surface neither redraws nor submits (SIGO-296: background streaming panes update every frame
    // without triggering full-surface redraws and presentations).
    const draws = countDraws();
    try {
      a.writer.publish(frame(["pane A2", "hidden"]), "");
      await expect.poll(() => a.renderer.readText()).toBe("pane A2\nhidden");
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 50)));
      expect(draws.count).toBe(0);
      // Visible panes still redraw normally when updated.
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
      .poll(async () => near(rgbAt(await shoot(container), 210, 110, container), RED))
      .toBe(true);

    // 600x300 container rounds up in 256 CSS px steps to 768x512 instead of over-allocating to window.screen.
    const canvas = container.querySelector<HTMLCanvasElement>("canvas[data-terminal-surface]");
    expect(canvas?.style.width).toBe("768px");
    expect(canvas?.style.height).toBe("512px");

    // Resizing container within the same 256px step reuses the existing canvas.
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

    // Update only A's text while B stays completely clean: A updates, B stays intact with no black artifacts, and gap stays transparent white.
    a.writer.publish(frame(["AAAAAAAA", "BBBBBBBB"]), "");
    await expect.poll(() => a.renderer.readText()).toBe("AAAAAAAA\nBBBBBBBB");
    await a.renderer.whenRendered(AbortSignal.timeout(5000));
    let shot = await shoot(container);
    expect(near(rgbAt(shot, 210, 110, container), RED)).toBe(true);
    expect(near(rgbAt(shot, 490, 110, container), BLUE)).toBe(true);
    expect(near(rgbAt(shot, 260, 60, container), 0xffffff)).toBe(true);
    expect(ink(shot, { x: 28, y: 28, width: 80, height: 40 }, container, RED)).toBeGreaterThan(40);
    expect(ink(shot, { x: 308, y: 28, width: 60, height: 20 }, container, BLUE)).toBeGreaterThan(
      20,
    );

    // Swap A and B positions and clip A slightly out of bounds; verify no stale pixels remain and new positions align cleanly.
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
    // Previous right-side B region should restore full page white with no ghosting.
    expect(near(rgbAt(shot, 400, 70, container), 0xffffff)).toBe(true);
    // New bottom-left B region shows blue background with ink.
    expect(near(rgbAt(shot, 210, 240, container), BLUE)).toBe(true);
    expect(ink(shot, { x: 28, y: 158, width: 60, height: 20 }, container, BLUE)).toBeGreaterThan(
      20,
    );
    // Out-of-bounds clipped A is red within x=0..110 and restores white beyond x=130.
    expect(near(rgbAt(shot, 100, 110, container), RED)).toBe(true);
    expect(near(rgbAt(shot, 130, 110, container), 0xffffff)).toBe(true);
  });

  test("标题栏图像与窗格同一遍画进单画布：按 layout 摆放、半透明按预乘混合、不放进 layout 就不画（SIGO-303）", async (context) => {
    if (skip) return context.skip(skip);
    const { surface, container, a } = await mountSurface(backend);
    const dpr = window.devicePixelRatio || 1;
    // Title bar bitmap: opaque green block on the left half, 50% black on the right half, transparent bottom row band.
    const bitmap = document.createElement("canvas");
    bitmap.width = Math.round(120 * dpr);
    bitmap.height = Math.round(30 * dpr);
    const paint = bitmap.getContext("2d");
    if (!paint) throw new Error("取不到 2d 上下文");
    paint.scale(dpr, dpr);
    paint.fillStyle = "#20a040";
    paint.fillRect(0, 0, 60, 20);
    paint.fillStyle = "rgba(0, 0, 0, 0.5)";
    paint.fillRect(60, 0, 60, 20);
    const image = surface.createImage();
    cleanups.push(() => image.dispose());
    image.update(bitmap, bitmap.width, bitmap.height);
    const clip = { x: 20, y: 60, width: 200, height: 100 };
    const origin = { x: 8, y: 8 };
    let seq = surface.layout({
      width: 600,
      height: 300,
      panes: [{ renderer: a.renderer, clip, origin }],
      chrome: [{ image, x: 20, y: 20 }],
    });
    await surface.whenPresented(seq);
    await expect
      .poll(async () => near(rgbAt(await shoot(container), 30, 30, container), 0x20a040))
      .toBe(true);
    let shot = await shoot(container);
    // 50% black over page white composites to mid grey (premultiplied blending, same as the page compositor).
    const grey = rgbAt(shot, 110, 30, container);
    expect(Math.abs(((grey >> 16) & 255) - 128)).toBeLessThanOrEqual(3);
    // Transparent band below the blocks keeps the page white; the pane under it is untouched.
    expect(near(rgbAt(shot, 30, 46, container), 0xffffff)).toBe(true);
    expect(near(rgbAt(shot, 210, 150, container), RED)).toBe(true);

    // Moving the image with the next layout moves it in the same frame as the pane; leaving it out of layout stops drawing it.
    seq = surface.layout({
      width: 600,
      height: 300,
      panes: [{ renderer: a.renderer, clip: { ...clip, x: 300 }, origin }],
      chrome: [{ image, x: 300, y: 20 }],
    });
    await surface.whenPresented(seq);
    shot = await shoot(container);
    expect(near(rgbAt(shot, 30, 30, container), 0xffffff)).toBe(true);
    expect(near(rgbAt(shot, 310, 30, container), 0x20a040)).toBe(true);
    expect(near(rgbAt(shot, 490, 150, container), RED)).toBe(true);
    seq = surface.layout({
      width: 600,
      height: 300,
      panes: [{ renderer: a.renderer, clip: { ...clip, x: 300 }, origin }],
    });
    await surface.whenPresented(seq);
    shot = await shoot(container);
    expect(near(rgbAt(shot, 310, 30, container), 0xffffff)).toBe(true);
  });

  test("masks rounded pane corners to transparent with smooth anti-aliasing and restores square corners when cleared", async (context) => {
    if (skip) return context.skip(skip);
    const { surface, container, a } = await mountSurface(backend);
    const clip = { x: 20, y: 20, width: 200, height: 100 };
    const origin = { x: 8, y: 8 };
    let seq = surface.layout({
      width: 600,
      height: 300,
      panes: [{ renderer: a.renderer, clip, origin, radius: { tl: 0, tr: 0, br: 16, bl: 16 } }],
    });
    await surface.whenPresented(seq);
    await expect
      .poll(async () => near(rgbAt(await shoot(container), 120, 70, container), RED))
      .toBe(true);

    let shot = await shoot(container);
    // Square top corners stay filled with pane background.
    expect(near(rgbAt(shot, 22, 22, container), RED)).toBe(true);
    expect(near(rgbAt(shot, 218, 22, container), RED)).toBe(true);
    // Outer regions of the 16px bottom corners are masked transparent, exposing the white container.
    expect(near(rgbAt(shot, 22, 118, container), 0xffffff)).toBe(true);
    expect(near(rgbAt(shot, 218, 118, container), 0xffffff)).toBe(true);
    // Pixels just inside the 16px arcs keep the pane background.
    expect(near(rgbAt(shot, 36, 114, container), RED)).toBe(true);
    expect(near(rgbAt(shot, 204, 114, container), RED)).toBe(true);
    // Diagonal across the bottom-left arc includes an anti-aliased blended pixel between white and RED.
    const scale = shot.width / container.getBoundingClientRect().width;
    let blended = 0;
    for (let step = 0; step <= Math.round(16 * scale); step += 1) {
      const px = Math.round(20 * scale) + step;
      const py = Math.round(120 * scale) - 1 - step;
      const at = (py * shot.width + px) * 4;
      const rgb =
        ((shot.data[at] ?? 0) << 16) | ((shot.data[at + 1] ?? 0) << 8) | (shot.data[at + 2] ?? 0);
      if (!near(rgb, RED) && !near(rgb, 0xffffff)) blended += 1;
    }
    expect(blended).toBeGreaterThan(0);

    // Dropping radius immediately restores square bottom corners.
    seq = surface.layout({
      width: 600,
      height: 300,
      panes: [{ renderer: a.renderer, clip, origin }],
    });
    await surface.whenPresented(seq);
    shot = await shoot(container);
    expect(near(rgbAt(shot, 22, 118, container), RED)).toBe(true);
    expect(near(rgbAt(shot, 218, 118, container), RED)).toBe(true);

    // Clipped offscreen edge does not draw a phantom rounded corner, while the unclipped corner still rounds.
    seq = surface.layout({
      width: 600,
      height: 300,
      panes: [
        {
          renderer: a.renderer,
          clip: { x: -10, y: 20, width: 120, height: 100 },
          origin,
          radius: { tl: 0, tr: 0, br: 16, bl: 16 },
        },
      ],
    });
    await surface.whenPresented(seq);
    shot = await shoot(container);
    expect(near(rgbAt(shot, 2, 118, container), RED)).toBe(true);
    expect(near(rgbAt(shot, 108, 118, container), 0xffffff)).toBe(true);
  });
});
