// 渲染 Worker 入口（ADR-0018）：一个页面一个 Worker、一个 GPU 设备，画全部窗格的画布（SIGO-187）。差分帧到达后
// 在下一个绘制批次里应用并绘制；同一批次里有新内容的窗格一起画、一起提交。主线程不参与绘制：它只转交画布、
// 外观与差分帧（见 client.ts）。没有 WebGPU 时回退 WebGL2：GL 上下文跟画布绑定，每个窗格自己一个设备。
//
// 本文件管消息分派与窗格生命周期；后端选择见 worker-device.ts，帧节拍与绘制见 worker-frames.ts，
// 字体登记见 worker-fonts.ts。
import type { WebRenderer } from "#wasm";

import { rendererRequestSchema } from "./contract.ts";
import type { RendererLook, RendererRequest } from "./contract.ts";
import { createPaneRenderer, startDevice } from "./worker-device.ts";
import { loadFonts, registerLocalFonts, storeLocalFonts } from "./worker-fonts.ts";
import { answerReads, applyPending, markDirty, nextFrame } from "./worker-frames.ts";
import { fail, messageOf, panes, post, scope } from "./worker-panes.ts";
import type { Pane } from "./worker-panes.ts";
import { openScreen, watchScreen } from "./worker-screen.ts";

/** 一个窗格一次绘制之前积压超过这么多份差分帧就先应用掉（动画帧被节流时不无限攒内存）。 */
const MAX_PENDING_FRAMES = 64;

const CURSOR_CODES = { block: 0, bar: 1, underline: 2 } as const;

/** 光标闪烁的半周期（与 CanvasRenderer 的 530ms 一致）。 */
const BLINK_INTERVAL_MS = 530;

function applyLook(pane: Pane, target: WebRenderer, next: RendererLook) {
  const familyChanged = pane.look?.fontFamily !== next.fontFamily;
  target.setMetrics(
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
  if (familyChanged) registerLocalFonts(target, next.fontFamily);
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
    if (!pane.renderer || pane.released) return;
    pane.blinkOn = !pane.blinkOn;
    pane.renderer.setCursorBlink(pane.blinkOn);
    markDirty(pane);
  }, BLINK_INTERVAL_MS);
}

async function open(pane: Pane, canvas: OffscreenCanvas) {
  let renderer: WebRenderer;
  try {
    renderer = await createPaneRenderer(canvas);
  } catch (error) {
    post({ kind: "unavailable", pane: pane.id, reason: messageOf(error) });
    return;
  }
  if (!panes.has(pane.id)) {
    renderer.free();
    return;
  }
  pane.renderer = renderer;
  try {
    if (pane.pendingCanvas) renderer.setCanvas(pane.pendingCanvas);
    if (pane.pendingSize) renderer.resize(pane.pendingSize.width, pane.pendingSize.height);
  } catch (error) {
    fail(pane, error);
    return;
  }
  pane.pendingCanvas = undefined;
  pane.pendingSize = undefined;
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
  // 释放这个窗格的 GPU 资源（实例缓冲、图集纹理、画布上下文）；共用设备与管线留给其余窗格。
  pane.renderer?.free();
  pane.renderer = undefined;
}

/** 隐藏时释放画布像素：WebGPU 换成 1×1 的画布，WebGL2 把画布改成 1×1。网格留着，换回来整屏重画。 */
function release(pane: Pane) {
  pane.released = true;
  const target = pane.renderer;
  if (!target) return;
  try {
    if (target.backend() === "webgpu") {
      pane.canvas = new OffscreenCanvas(1, 1);
      target.setCanvas(pane.canvas);
    } else target.resize(1, 1);
  } catch (error) {
    fail(pane, error);
  }
}

function handle(request: RendererRequest) {
  switch (request.kind) {
    case "init":
      // 一开始就建设备、选后端：主线程等后端定了才建画布（WebGPU 换画布、WebGL2 改尺寸）。
      startDevice(request.backend).catch((error: unknown) => {
        post({ kind: "unavailable", reason: messageOf(error) });
      });
      return;
    case "localFonts":
      storeLocalFonts(request.family, request.fonts);
      return;
    case "open": {
      if (panes.has(request.pane)) return;
      const pane: Pane = {
        id: request.pane,
        report: request.report,
        canvas: request.canvas,
        renderer: undefined,
        pendingCanvas: undefined,
        pendingSize: undefined,
        look: undefined,
        pending: [],
        received: 1,
        applied: 0,
        applyMs: 0,
        dirty: false,
        released: false,
        failed: false,
        blinkTimer: undefined,
        blinkOn: true,
        screen: undefined,
        reads: [],
      };
      panes.set(pane.id, pane);
      void open(pane, request.canvas);
      return;
    }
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
    case "capture":
      pane.capture = request.generation;
      markDirty(pane);
      return;
    case "canvas":
      pane.canvas = request.canvas;
      pane.released = false;
      if (!pane.renderer) pane.pendingCanvas = request.canvas;
      else {
        try {
          pane.renderer.setCanvas(request.canvas);
        } catch (error) {
          fail(pane, error);
        }
      }
      markDirty(pane);
      return;
    case "resize":
      pane.released = false;
      if (!pane.renderer) pane.pendingSize = { width: request.width, height: request.height };
      else {
        try {
          pane.renderer.resize(request.width, request.height);
        } catch (error) {
          fail(pane, error);
        }
      }
      markDirty(pane);
      return;
    case "release":
      pane.capture = undefined;
      release(pane);
      return;
    case "look":
      if (pane.renderer) applyLook(pane, pane.renderer, request.look);
      pane.look = request.look;
      applyBlink(pane, request.look.cursorBlink);
      void loadFonts(request.look.fonts);
      markDirty(pane);
      return;
    case "frame":
      pane.pending.push(request.frame);
      if (pane.renderer && pane.pending.length > MAX_PENDING_FRAMES) {
        try {
          applyPending(pane, pane.renderer);
        } catch (error) {
          fail(pane, error);
        }
      }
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

scope.addEventListener("message", (event) => {
  const parsed = rendererRequestSchema.safeParse(event.data);
  if (!parsed.success) {
    post({ kind: "error", message: `渲染 Worker 收到不合规消息：${parsed.error.message}` });
    return;
  }
  handle(parsed.data);
});
