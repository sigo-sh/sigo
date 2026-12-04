// Renderer module message dispatch (ADR-0018): one renderer module and one GPU device per page, drawing all panes (SIGO-187).
// New screen SAB frames (ADR-0028) are read and rendered in the next draw batch; panes with new content in the same batch draw and submit together.
// Falls back to WebGL2 when WebGPU is unavailable. All main-area panes draw on the same single surface (SIGO-286), see worker-surfaces.ts.
// Runs on the main thread (ADR-0028: main-thread commit, presented in the same frame as DOM): client calls `receive` directly and receives events via setOutlet.
//
// This file handles message dispatch and pane lifecycle; see worker-device.ts for backend selection, worker-frames.ts for frame pacing and drawing,
// and worker-fonts.ts for font registration.
import type { WebRenderer } from "#wasm";

import { rendererRequestSchema } from "./contract.ts";
import type { RendererLook, RendererRequest } from "./contract.ts";
import { chooseBackend } from "./worker-device.ts";
import { registerLocalFonts, storeLocalFonts } from "./worker-fonts.ts";
import { answerReads, markDirty, nextFrame } from "./worker-frames.ts";
import { fail, messageOf, panes, post, surfaces } from "./worker-panes.ts";
import type { Pane } from "./worker-panes.ts";
import { openScreen, watchScreen } from "./worker-screen.ts";
import {
  closeSurface,
  layoutSurface,
  openSurface,
  resizeSurface,
  surfaceReady,
  swapSurfaceCanvas,
} from "./worker-surfaces.ts";

const CURSOR_CODES = { block: 0, bar: 1, underline: 2 } as const;

/** Half-period of cursor blink (matches CanvasRenderer's 530ms). */
const BLINK_INTERVAL_MS = 530;

function applyLook(pane: Pane, target: WebRenderer, next: RendererLook) {
  const familyChanged = pane.look?.fontFamily !== next.fontFamily;
  // Switched to a newly created shared atlas on the single surface (SIGO-286): register local fonts on it too.
  const fresh = target.setMetrics(
    next.cellWidth,
    next.cellHeight,
    next.baseline,
    next.dpr,
    next.fontSize,
    next.fontFamily,
  );
  target.setTheme(next.foreground, next.background, next.cursor, Uint32Array.from(next.palette));
  target.setCursor(CURSOR_CODES[next.cursorStyle], next.focused);
  target.setSelectionColors(next.selectionBackground, next.selectionForeground);
  if (familyChanged || fresh) registerLocalFonts(target, next.fontFamily);
}

/** Source of cursor blink ticks: invokes `tick` every `ms` milliseconds and returns a stop function. */
export interface BlinkTimers {
  start(tick: () => void, ms: number): () => void;
}

const REAL_BLINK_TIMERS: BlinkTimers = {
  start(tick, ms) {
    const timer = setInterval(tick, ms);
    return () => clearInterval(timer);
  },
};

let blinkTimers: BlinkTimers = REAL_BLINK_TIMERS;

/**
 * Swap the blink timer source (tests use manually driven fake timers to make on/off transitions deterministic);
 * pass undefined to restore real timers. Affects only panes that start blinking afterward.
 */
export function setBlinkTimers(timers: BlinkTimers | undefined): void {
  blinkTimers = timers ?? REAL_BLINK_TIMERS;
}

/** Cursor blink: toggle only the cursor instance's on/off phase and draw a frame (cells are not rebuilt). Steady on when not blinking. */
function applyBlink(pane: Pane, enabled: boolean) {
  if (enabled === (pane.stopBlink !== undefined)) return;
  pane.stopBlink?.();
  pane.stopBlink = undefined;
  pane.blinkOn = true;
  pane.renderer?.setCursorBlink(true);
  if (!enabled) return;
  pane.stopBlink = blinkTimers.start(() => {
    if (!pane.renderer) return;
    pane.blinkOn = !pane.blinkOn;
    pane.renderer.setCursorBlink(pane.blinkOn);
    markDirty(pane);
  }, BLINK_INTERVAL_MS);
}

async function open(pane: Pane) {
  let renderer: WebRenderer;
  try {
    const surface = await surfaceReady(pane.surface);
    if (!surface) throw new Error("单画布不可用");
    renderer = surface.pane();
  } catch (error) {
    post({ kind: "unavailable", pane: pane.id, reason: messageOf(error) });
    return;
  }
  if (!panes.has(pane.id)) {
    renderer.free();
    return;
  }
  pane.renderer = renderer;
  if (pane.look) {
    const { look } = pane;
    pane.look = undefined;
    applyLook(pane, renderer, look);
    pane.look = look;
  }
  renderer.setCursorBlink(pane.blinkOn);
  post({ kind: "ready", pane: pane.id });
  markDirty(pane);
}

/** Attach (or detach) a screen SAB: stop the old wait loop and read the new one from the full screen. */
function attachScreen(pane: Pane, buffer: SharedArrayBuffer | null) {
  if (pane.screen) pane.screen.stopped = true;
  pane.screen = undefined;
  if (!buffer) return;
  try {
    const screen = openScreen(buffer);
    pane.screen = screen;
    watchScreen(
      screen,
      () => {
        if (panes.get(pane.id) === pane) markDirty(pane);
      },
      nextFrame,
    );
  } catch (error) {
    fail(pane, error);
  }
}

function close(pane: Pane) {
  attachScreen(pane, null);
  panes.delete(pane.id);
  applyBlink(pane, false);
  pane.pending.length = 0;
  // Release this pane's GPU resources (instance buffers, etc.); shared device, surface, and atlas remain for other panes.
  pane.renderer?.free();
  pane.renderer = undefined;
}

function newPane(id: number, report: boolean, surface: number): Pane {
  return {
    id,
    report,
    renderer: undefined,
    look: undefined,
    pending: [],
    received: 1,
    applied: 0,
    applyMs: 0,
    dirty: false,
    prepared: false,
    failed: false,
    stopBlink: undefined,
    blinkOn: true,
    screen: undefined,
    reads: [],
    surface,
  };
}

function handle(request: RendererRequest) {
  switch (request.kind) {
    case "surface":
      openSurface(request.surface, request.canvas, request.backend);
      return;
    case "surfaceCanvas":
      swapSurfaceCanvas(request.surface, request.canvas);
      return;
    case "surfaceResize":
      resizeSurface(request.surface, request.width, request.height);
      return;
    case "layout":
      layoutSurface(request.surface, request.seq, request.panes);
      return;
    case "surfaceClose":
      closeSurface(request.surface);
      return;
    case "openOnSurface": {
      if (panes.has(request.pane) || !surfaces.has(request.surface)) return;
      const pane = newPane(request.pane, request.report, request.surface);
      panes.set(pane.id, pane);
      void open(pane);
      return;
    }
    case "init": {
      // Choose backend upfront: the host waits for backend selection before creating the single surface (WebGPU swaps canvas, WebGL2 resizes).
      const { host } = request;
      chooseBackend(request.backend).then(
        (backend) => post({ kind: "backend", host, backend }),
        (error: unknown) => post({ kind: "unavailable", host, reason: messageOf(error) }),
      );
      return;
    }
    case "localFonts":
      storeLocalFonts(request.family, request.fonts);
      return;
  }
  const pane = panes.get(request.pane);
  if (!pane) return;
  if (request.kind === "read") {
    pane.reads.push(request.id);
    if (!pane.dirty) answerReads(pane);
    return;
  }
  pane.received += 1;
  switch (request.kind) {
    case "look":
      if (pane.renderer) applyLook(pane, pane.renderer, request.look);
      pane.look = request.look;
      applyBlink(pane, request.look.cursorBlink);
      markDirty(pane);
      return;
    case "screen":
      attachScreen(pane, request.buffer);
      markDirty(pane);
      return;
    case "overlay":
      pane.pending.push(request.overlay);
      markDirty(pane);
      return;
    case "close":
      close(pane);
      return;
  }
}

/** Receive one message (called directly by client). */
export function receive(data: unknown): void {
  const parsed = rendererRequestSchema.safeParse(data);
  if (!parsed.success) {
    post({ kind: "error", message: `渲染模块收到不合规消息：${parsed.error.message}` });
    return;
  }
  handle(parsed.data);
}
export { setOutlet } from "./worker-panes.ts";
