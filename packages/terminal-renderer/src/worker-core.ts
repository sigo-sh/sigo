// 渲染模块的消息分派（ADR-0018）：一个页面一个渲染模块、一个 GPU 设备，画全部窗格（SIGO-187）。屏幕 SAB 的新帧
// （ADR-0028）到达后在下一个绘制批次里读进来并绘制；同一批次里有新内容的窗格一起画、一起提交。没有 WebGPU 时回退
// WebGL2。主区全部窗格画在同一块单画布上（SIGO-286），见 worker-surfaces.ts。
// 模块跑在主线程（ADR-0028：主线程提交，与 DOM 同一帧上屏）：client 直接调 `receive`，事件经 setOutlet 回给它。
//
// 本文件管消息分派与窗格生命周期；后端选择见 worker-device.ts，帧节拍与绘制见 worker-frames.ts，
// 字体登记见 worker-fonts.ts。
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

/** 光标闪烁的半周期（与 CanvasRenderer 的 530ms 一致）。 */
const BLINK_INTERVAL_MS = 530;

function applyLook(pane: Pane, target: WebRenderer, next: RendererLook) {
  const familyChanged = pane.look?.fontFamily !== next.fontFamily;
  // 单画布上换到了一份新建的共用图集（SIGO-286）：也要给它登记本机字体。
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

/** 光标闪烁：只切光标实例的亮暗相再画一帧（格子不重建）。不闪时恒亮。 */
function applyBlink(pane: Pane, enabled: boolean) {
  if (enabled === (pane.blinkTimer !== undefined)) return;
  if (pane.blinkTimer !== undefined) clearInterval(pane.blinkTimer);
  pane.blinkTimer = undefined;
  pane.blinkOn = true;
  pane.renderer?.setCursorBlink(true);
  if (!enabled) return;
  pane.blinkTimer = setInterval(() => {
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

/** 换上（或卸下）屏幕 SAB：旧的等待循环停下，新的从整屏读起。 */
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
  // 释放这个窗格的 GPU 资源（实例缓冲等）；共用设备、画面与图集留给其余窗格。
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
    blinkTimer: undefined,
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
      // 一开始就选后端：宿主等后端定了才建单画布（WebGPU 换画布、WebGL2 改尺寸）。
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

/** 收一条消息（client 直接调）。 */
export function receive(data: unknown): void {
  const parsed = rendererRequestSchema.safeParse(data);
  if (!parsed.success) {
    post({ kind: "error", message: `渲染模块收到不合规消息：${parsed.error.message}` });
    return;
  }
  handle(parsed.data);
}
export { setOutlet } from "./worker-panes.ts";
