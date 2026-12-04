// Single-surface lifecycle (ADR-0028, SIGO-286): create surface, swap canvas / resize, receive layout, close surface.
// Frame rendering is handled by drawSurface in worker-frames.ts. Layout (which panes to draw and where) is provided wholesale and drawn immediately on receipt
// without waiting for rAF, so panes reflow in the same frame as DOM titlebars.
import type { WebSurface } from "#wasm";

import type { RendererBackend, SurfacePlacement } from "./contract.ts";
import { createSurface } from "./worker-device.ts";
import { drawNow, markSurfaceDirty } from "./worker-frames.ts";
import { messageOf, surfaces } from "./worker-panes.ts";
import type { Surface } from "./worker-panes.ts";

const ready = new Map<number, Promise<WebSurface | undefined>>();

/** Resolves when this surface is created (or undefined if creation fails, in which case panes treat the renderer as unavailable). */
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

/** Swap canvas (WebGPU): when pixel dimensions change, the main thread creates a canvas at the new size and passes it here. */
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

/** Resize canvas pixel dimensions (WebGL2). */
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

/** Panes and positions for this frame: replace wholesale and draw immediately. */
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
