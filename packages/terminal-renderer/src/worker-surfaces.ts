// 单画布的生命周期（ADR-0028，SIGO-286）：建画面、换画布 / 改尺寸、收布局、关画面。一帧怎么画见 worker-frames.ts
// 的 drawSurface。布局（这一帧画哪些窗格、各在哪）一次整份给出，收到即画，不等下一个动画帧：窗格与 DOM 标题栏
// 要同帧重排。
import type { WebSurface } from "#wasm";

import type { RendererBackend, SurfacePlacement } from "./contract.ts";
import { createSurface } from "./worker-device.ts";
import { drawNow, markSurfaceDirty } from "./worker-frames.ts";
import { messageOf, surfaces } from "./worker-panes.ts";
import type { Surface } from "./worker-panes.ts";

const ready = new Map<number, Promise<WebSurface | undefined>>();

/** 建好（或建不出来）这块画面时兑现；建不出来时窗格按渲染器不可用处理。 */
export function surfaceReady(id: number): Promise<WebSurface | undefined> {
  return ready.get(id) ?? Promise.resolve(undefined);
}

function settle(surface: Surface, target: WebSurface): WebSurface | undefined {
  if (surfaces.get(surface.id) !== surface) {
    target.free();
    return undefined;
  }
  surface.target = target;
  try {
    if (surface.pendingCanvas) target.setCanvas(surface.pendingCanvas);
    if (surface.pendingSize) target.resize(surface.pendingSize.width, surface.pendingSize.height);
  } catch (error) {
    console.error(`单画布换画布失败：${messageOf(error)}`);
    surface.failed = true;
  }
  surface.pendingCanvas = undefined;
  surface.pendingSize = undefined;
  markSurfaceDirty(surface);
  return target;
}

export function openSurface(id: number, canvas: HTMLCanvasElement, backend: RendererBackend): void {
  if (surfaces.has(id)) return;
  const surface: Surface = {
    id,
    backend,
    target: undefined,
    pendingCanvas: undefined,
    pendingSize: undefined,
    placements: [],
    seq: 0,
    presentedSeq: 0,
    dirty: false,
    failed: false,
  };
  surfaces.set(id, surface);
  ready.set(
    id,
    createSurface(canvas, backend).then(
      (target) => settle(surface, target),
      (error: unknown) => {
        console.warn(`单画布不可用：${messageOf(error)}`);
        surface.failed = true;
        return undefined;
      },
    ),
  );
}

/** 换画布（WebGPU）：画布像素尺寸变了，主线程按新尺寸建好再交过来。 */
export function swapSurfaceCanvas(id: number, canvas: HTMLCanvasElement): void {
  const surface = surfaces.get(id);
  if (!surface) return;
  if (!surface.target) {
    surface.pendingCanvas = canvas;
    return;
  }
  try {
    surface.target.setCanvas(canvas);
  } catch (error) {
    console.error(`单画布换画布失败：${messageOf(error)}`);
    surface.failed = true;
  }
  markSurfaceDirty(surface);
}

/** 改画布像素尺寸（WebGL2）。 */
export function resizeSurface(id: number, width: number, height: number): void {
  const surface = surfaces.get(id);
  if (!surface) return;
  if (!surface.target) {
    surface.pendingSize = { width, height };
    return;
  }
  try {
    surface.target.resize(width, height);
  } catch (error) {
    console.error(`单画布改尺寸失败：${messageOf(error)}`);
    surface.failed = true;
  }
  markSurfaceDirty(surface);
}

/** 这一帧画哪些窗格、各在哪：整份替换，收到即画。 */
export function layoutSurface(
  id: number,
  seq: number,
  placements: readonly SurfacePlacement[],
): void {
  const surface = surfaces.get(id);
  if (!surface) return;
  surface.placements = placements;
  surface.seq = Math.max(surface.seq, seq);
  surface.dirty = true;
  drawNow();
}

export function closeSurface(id: number): void {
  const surface = surfaces.get(id);
  if (!surface) return;
  surfaces.delete(id);
  ready.delete(id);
  surface.target?.free();
  surface.target = undefined;
}
