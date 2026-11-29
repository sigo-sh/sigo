// 渲染 Worker 入口（ADR-0018）：持有一个窗格的 wasm 渲染器，差分帧到达后在下一个动画帧里应用并绘制。
// 主线程不参与绘制：它只转交画布、外观与差分帧（见 client.ts）。
import init, { WebRenderer } from "#wasm";

import { rendererRequestSchema } from "./contract.ts";
import type {
  RendererEvent,
  RendererFontFace,
  RendererLocalFont,
  RendererLook,
  RendererOverlay,
} from "./contract.ts";

/** Worker 全局里用到的部分（包按 DOM lib 编译，不引入 WebWorker lib 以免两套全局类型冲突）。 */
interface WorkerScope {
  addEventListener(type: "message", listener: (event: MessageEvent<unknown>) => void): void;
  postMessage(message: RendererEvent): void;
  close(): void;
  requestAnimationFrame?: (callback: () => void) => number;
  fonts?: FontFaceSet;
}

const scope = globalThis as unknown as WorkerScope;

/** 一次动画帧之前积压超过这么多份差分帧就先应用掉（动画帧被节流时不无限攒内存）。 */
const MAX_PENDING_FRAMES = 64;
/**
 * 距上次绘制超过这么久（120Hz 的一帧）时，新内容到达就立刻画（下一个宏任务，先收齐同一批消息），不等 Worker 的
 * 动画帧：Chromium 里 Worker 的动画帧与页面同一个垂直同步，内容在帧中间到达时要多等将近一整帧（P0 基线里
 * paint 一跳的「多等一帧」）。连续输出时两次绘制间隔不足这个数，退回动画帧合并，一帧最多画一次。
 */
const IMMEDIATE_AFTER_MS = 1000 / 120;

const CURSOR_CODES = { block: 0, bar: 1, underline: 2 } as const;

/** 光标闪烁的半周期（与 CanvasRenderer 的 530ms 一致）。 */
const BLINK_INTERVAL_MS = 530;

const NONE = new Uint32Array(0);

let renderer: WebRenderer | undefined;
/** 设备还没建好时换来的画布：建好后再换上。 */
let pendingCanvas: OffscreenCanvas | undefined;
let report = false;
let disposed = false;
let look: RendererLook | undefined;
let scheduled = false;
let lastDraw = Number.NEGATIVE_INFINITY;
let failed = false;
/** 待应用的差分帧与交互图层，按收到的顺序（图层要配合同一时刻的网格尺寸）。 */
const pending: (ArrayBuffer | RendererOverlay)[] = [];
let blinkTimer: ReturnType<typeof setInterval> | undefined;
let blinkOn = true;
let pendingApplyMs = 0;
/** 收到的消息数（含 init）；画一帧时记下，随 rendered 报回。 */
let received = 0;
let pendingApplied = 0;
const loadedFonts = new Set<string>();
/** 设备还没建好时收到的本机字体：建好后再登记。 */
let pendingLocalFonts: RendererLocalFont[] | undefined;

function post(event: RendererEvent) {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker 全局的 postMessage 没有 targetOrigin（发回创建它的页面）
  scope.postMessage(event);
}

function fail(error: unknown) {
  if (failed) return;
  failed = true;
  post({ kind: "error", message: error instanceof Error ? error.message : String(error) });
}

function nextFrame(callback: () => void) {
  if (scope.requestAnimationFrame) scope.requestAnimationFrame(callback);
  else setTimeout(callback, 0);
}

function applyLook(target: WebRenderer, next: RendererLook) {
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
}

/** 光标闪烁：只切光标实例的亮暗相再画一帧（格子不重建）。不闪时恒亮。 */
function applyBlink(enabled: boolean) {
  if (enabled === (blinkTimer !== undefined)) return;
  if (blinkTimer !== undefined) clearInterval(blinkTimer);
  blinkTimer = undefined;
  blinkOn = true;
  renderer?.setCursorBlink(true);
  if (!enabled) return;
  blinkTimer = setInterval(() => {
    if (!renderer || disposed) return;
    blinkOn = !blinkOn;
    renderer.setCursorBlink(blinkOn);
    schedule();
  }, BLINK_INTERVAL_MS);
}

function applyOverlay(target: WebRenderer, overlay: RendererOverlay) {
  const { history, selection, link, scrollbar, preedit } = overlay;
  target.setOverlay(
    history?.rows ?? 0,
    history?.cells ?? NONE,
    history?.text ?? "",
    selection
      ? Uint32Array.of(selection.startRow, selection.startCol, selection.endRow, selection.endCol)
      : NONE,
    link ? Uint32Array.of(link.row, link.startCol, link.endCol) : NONE,
    scrollbar
      ? Float32Array.of(
          scrollbar.left,
          scrollbar.trackTop,
          scrollbar.trackHeight,
          scrollbar.thumbTop,
          scrollbar.thumbHeight,
          scrollbar.opacity,
          scrollbar.scrolled ? 1 : 0,
        )
      : new Float32Array(0),
    preedit?.cells ?? NONE,
    preedit?.text ?? "",
  );
}

function fontKey(face: RendererFontFace) {
  return JSON.stringify(face);
}

/** 在 Worker 的字体集里登记页面的 Web 字体；加载完后整屏重新光栅（之前可能按回退字体画了）。 */
async function loadFonts(faces: readonly RendererFontFace[]) {
  const fonts = scope.fonts;
  if (!fonts) return;
  const loads: Promise<FontFace>[] = [];
  for (const face of faces) {
    const key = fontKey(face);
    if (loadedFonts.has(key)) continue;
    loadedFonts.add(key);
    const font = new FontFace(face.family, face.source, {
      ...(face.weight && { weight: face.weight }),
      ...(face.style && { style: face.style }),
      ...(face.stretch && { stretch: face.stretch }),
      ...(face.unicodeRange && { unicodeRange: face.unicodeRange }),
    });
    fonts.add(font);
    loads.push(font.load());
  }
  if (!loads.length) return;
  // 个别字体文件加载失败不影响其余字形，按回退字体画。
  await Promise.allSettled(loads);
  if (renderer && !disposed) {
    renderer.resetGlyphs();
    schedule();
  }
}

/** 整组替换本机字体；个别文件不是可用字体时跳过（Rust 侧校验）。 */
function applyLocalFonts(target: WebRenderer, fonts: readonly RendererLocalFont[]) {
  target.clearFonts();
  for (const font of fonts) {
    try {
      target.addFont(new Uint8Array(font.data), font.family, font.style);
    } catch (error) {
      console.warn(`渲染器跳过本机字体 ${font.family}：`, error);
    }
  }
}

function applyPending(target: WebRenderer) {
  const begin = performance.now();
  for (let item = pending.shift(); item; item = pending.shift()) {
    if (!(item instanceof ArrayBuffer)) {
      applyOverlay(target, item);
      continue;
    }
    target.applyFrame(new Uint8Array(item));
    pendingApplied += 1;
  }
  pendingApplyMs += performance.now() - begin;
}

function draw() {
  scheduled = false;
  const target = renderer;
  if (!target || disposed || failed) return;
  const seq = received;
  const begin = performance.now();
  lastDraw = begin;
  try {
    applyPending(target);
    const rendered = performance.now();
    target.render();
    const submitted = performance.now();
    const frames = pendingApplied;
    const applyMs = pendingApplyMs;
    void target.gpuIdle().then(() => {
      if (disposed) return;
      const gpuError = target.takeError();
      if (gpuError) {
        fail(new Error(`GPU 报错：${gpuError}`));
        return;
      }
      if (report) {
        post({
          kind: "rendered",
          seq,
          frames,
          applyMs,
          renderMs: submitted - rendered,
          gpuMs: performance.now() - begin,
        });
      }
    });
    pendingApplied = 0;
    pendingApplyMs = 0;
  } catch (error) {
    fail(error);
  }
}

function schedule() {
  if (scheduled || disposed) return;
  scheduled = true;
  if (performance.now() - lastDraw >= IMMEDIATE_AFTER_MS) setTimeout(draw, 0);
  else nextFrame(draw);
}

async function start(canvas: OffscreenCanvas) {
  try {
    await init();
    renderer = await WebRenderer.create(canvas);
  } catch (error) {
    post({ kind: "unavailable", reason: error instanceof Error ? error.message : String(error) });
    return;
  }
  if (disposed) {
    renderer.free();
    renderer = undefined;
    return;
  }
  try {
    if (pendingCanvas) renderer.setCanvas(pendingCanvas);
  } catch (error) {
    fail(error);
    return;
  }
  pendingCanvas = undefined;
  if (look) applyLook(renderer, look);
  if (pendingLocalFonts) applyLocalFonts(renderer, pendingLocalFonts);
  pendingLocalFonts = undefined;
  renderer.setCursorBlink(blinkOn);
  post({ kind: "ready" });
  schedule();
}

scope.addEventListener("message", (event) => {
  const parsed = rendererRequestSchema.safeParse(event.data);
  if (!parsed.success) {
    fail(new Error(`渲染 Worker 收到不合规消息：${parsed.error.message}`));
    return;
  }
  const request = parsed.data;
  received += 1;
  switch (request.kind) {
    case "init":
      report = request.report;
      void start(request.canvas);
      return;
    case "canvas":
      if (!renderer) {
        pendingCanvas = request.canvas;
        return;
      }
      try {
        renderer.setCanvas(request.canvas);
      } catch (error) {
        fail(error);
      }
      schedule();
      return;
    case "look":
      look = request.look;
      if (renderer) applyLook(renderer, look);
      applyBlink(look.cursorBlink);
      void loadFonts(look.fonts);
      schedule();
      return;
    case "frame":
      pending.push(request.frame);
      if (renderer && pending.length > MAX_PENDING_FRAMES) {
        try {
          applyPending(renderer);
        } catch (error) {
          fail(error);
        }
      }
      schedule();
      return;
    case "localFonts":
      if (!renderer) {
        pendingLocalFonts = request.fonts;
        return;
      }
      applyLocalFonts(renderer, request.fonts);
      schedule();
      return;
    case "overlay":
      pending.push(request.overlay);
      schedule();
      return;
    case "dispose":
      disposed = true;
      applyBlink(false);
      renderer?.free();
      renderer = undefined;
      scope.close();
      return;
  }
});
