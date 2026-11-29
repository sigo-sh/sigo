// 渲染 Worker 入口（ADR-0018）：一个页面一个 Worker、一个 GPU 设备，画全部窗格的画布（SIGO-187）。差分帧到达后
// 在下一个绘制批次里应用并绘制；同一批次里有新内容的窗格一起画、一起提交。主线程不参与绘制：它只转交画布、
// 外观与差分帧（见 client.ts）。没有 WebGPU 时回退 WebGL2：GL 上下文跟画布绑定，每个窗格自己一个设备。
import init, { LocalFont, WebDevice, WebRenderer } from "#wasm";

import { rendererRequestSchema } from "./contract.ts";
import type {
  RendererBackend,
  RendererBackendPreference,
  RendererEvent,
  RendererFontFace,
  RendererLocalFont,
  RendererLook,
  RendererOverlay,
  RendererRequest,
} from "./contract.ts";

/** Worker 全局里用到的部分（包按 DOM lib 编译，不引入 WebWorker lib 以免两套全局类型冲突）。 */
interface WorkerScope {
  addEventListener(type: "message", listener: (event: MessageEvent<unknown>) => void): void;
  postMessage(message: RendererEvent): void;
  requestAnimationFrame?: (callback: () => void) => number;
  fonts?: FontFaceSet;
}

const scope = globalThis as unknown as WorkerScope;

/** 一个窗格一次绘制之前积压超过这么多份差分帧就先应用掉（动画帧被节流时不无限攒内存）。 */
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

/** 一个窗格在 Worker 里的状态。 */
interface Pane {
  readonly id: number;
  readonly report: boolean;
  renderer: WebRenderer | undefined;
  /** 渲染器还没建好时换来的画布或尺寸：建好后再用上。 */
  pendingCanvas: OffscreenCanvas | undefined;
  pendingSize: { width: number; height: number } | undefined;
  look: RendererLook | undefined;
  /** 待应用的差分帧与交互图层，按收到的顺序（图层要配合同一时刻的网格尺寸）。 */
  readonly pending: (ArrayBuffer | RendererOverlay)[];
  /** 收到的这个窗格的消息数（含 open）；画一帧时记下，随 rendered 报回。 */
  received: number;
  applied: number;
  applyMs: number;
  dirty: boolean;
  /** 隐藏时释放了画布像素：换回画布（或改回尺寸）之前不画。 */
  released: boolean;
  failed: boolean;
  blinkTimer: ReturnType<typeof setInterval> | undefined;
  blinkOn: boolean;
  /** 等这一帧画完再回的读文字请求。 */
  readonly reads: number[];
}

const panes = new Map<number, Pane>();
let preference: RendererBackendPreference = "auto";
/** Worker 的后端：WebGPU 时兑现共用设备；WebGL2 时兑现 undefined（窗格各建各的）；都不行时拒绝。 */
let device: Promise<WebDevice | undefined> | undefined;
let backend: RendererBackend | undefined;
let scheduled = false;
let lastDraw = Number.NEGATIVE_INFINITY;
const loadedFonts = new Set<string>();
/** 已登记的本机字体（按字体设置里的族列表），同族窗格共用同一份字节。 */
const localFonts = new Map<string, LocalFont[]>();

function post(event: RendererEvent) {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker 全局的 postMessage 没有 targetOrigin（发回创建它的页面）
  scope.postMessage(event);
}

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function fail(pane: Pane, error: unknown) {
  if (pane.failed) return;
  pane.failed = true;
  post({ kind: "error", pane: pane.id, message: messageOf(error) });
}

function nextFrame(callback: () => void) {
  if (scope.requestAnimationFrame) scope.requestAnimationFrame(callback);
  else setTimeout(callback, 0);
}

/** 第一次开窗格时选后端：先试 WebGPU（除非强制 WebGL2），拿不到适配器回退 WebGL2。 */
function ensureDevice(): Promise<WebDevice | undefined> {
  device ??= (async () => {
    await init();
    if (preference === "auto") {
      try {
        const created = await WebDevice.create();
        backend = "webgpu";
        post({ kind: "backend", backend });
        return created;
      } catch (error) {
        console.warn(`渲染器拿不到 WebGPU，回退 WebGL2：${messageOf(error)}`);
      }
    }
    if (!webgl2Available()) throw new Error("没有 WebGPU，也没有 WebGL2");
    backend = "webgl2";
    post({ kind: "backend", backend });
    return undefined;
  })();
  return device;
}

function webgl2Available() {
  try {
    return new OffscreenCanvas(1, 1).getContext("webgl2") !== null;
  } catch {
    // 取上下文抛错按不可用处理。
    return false;
  }
}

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

function applyOverlay(target: WebRenderer, overlay: RendererOverlay) {
  const { history, selection, link, scrollbar, preedit } = overlay;
  target.setOverlay(
    history?.rows ?? 0,
    history?.cells ?? NONE,
    history?.text ?? "",
    selection
      ? Uint32Array.of(
          selection.startRow,
          selection.startCol,
          selection.endRow,
          selection.endCol,
          selection.rectangle ? 1 : 0,
        )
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
  // 亚行滚动与搜索匹配（SIGO-192）：各一个入口，没有时清零 / 清空。
  target.setScroll(overlay.scroll ?? 0);
  target.setMatches(overlay.matches?.spans ?? NONE, overlay.matches?.active ?? -1);
  // 预测回显（SIGO-191）：单独一个入口，没有时清空。
  const prediction = overlay.prediction;
  target.setPrediction(
    prediction?.cells ?? NONE,
    prediction?.text ?? "",
    prediction?.cursor ? Uint32Array.of(prediction.cursor.col, prediction.cursor.row) : NONE,
  );
}

function fontKey(face: RendererFontFace) {
  return JSON.stringify(face);
}

/** 在 Worker 的字体集里登记页面的 Web 字体；加载完后全部窗格重新光栅（之前可能按回退字体画了）。 */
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
  for (const pane of panes.values()) {
    if (!pane.renderer) continue;
    pane.renderer.resetGlyphs();
    markDirty(pane);
  }
}

/** 给窗格登记它字体设置对应的本机字体（整组替换）；个别文件不是可用字体时跳过（Rust 侧校验）。 */
function registerLocalFonts(target: WebRenderer, family: string) {
  target.clearFonts();
  for (const font of localFonts.get(family) ?? []) {
    try {
      target.addFont(font);
    } catch (error) {
      console.warn(`渲染器跳过本机字体 ${family}：`, error);
    }
  }
}

/** 一个字体族的本机字体到了：替换存的那份，同族窗格重新登记。 */
function storeLocalFonts(family: string, fonts: readonly RendererLocalFont[]) {
  for (const old of localFonts.get(family) ?? []) old.free();
  localFonts.set(
    family,
    fonts.map((font) => new LocalFont(new Uint8Array(font.data), font.family, font.style)),
  );
  for (const pane of panes.values()) {
    if (!pane.renderer || pane.look?.fontFamily !== family) continue;
    registerLocalFonts(pane.renderer, family);
    markDirty(pane);
  }
}

function applyPending(pane: Pane, target: WebRenderer) {
  const begin = performance.now();
  for (let item = pane.pending.shift(); item; item = pane.pending.shift()) {
    if (!(item instanceof ArrayBuffer)) {
      applyOverlay(target, item);
      continue;
    }
    target.applyFrame(new Uint8Array(item));
    pane.applied += 1;
  }
  pane.applyMs += performance.now() - begin;
}

interface Drawn {
  readonly pane: Pane;
  readonly target: WebRenderer;
  readonly seq: number;
  readonly frames: number;
  readonly applyMs: number;
  readonly renderMs: number;
}

/** 画一个窗格；失败时这个窗格报错，不影响其余窗格。 */
function drawPane(pane: Pane): Drawn | undefined {
  const target = pane.renderer;
  if (!target || pane.failed || pane.released) return undefined;
  try {
    applyPending(pane, target);
    const begin = performance.now();
    target.render();
    const drawn = {
      pane,
      target,
      seq: pane.received,
      frames: pane.applied,
      applyMs: pane.applyMs,
      renderMs: performance.now() - begin,
    };
    pane.applied = 0;
    pane.applyMs = 0;
    return drawn;
  } catch (error) {
    fail(pane, error);
    return undefined;
  }
}

/** 回读文字请求：网格就是刚画上的那份（有待画内容时 drawAll 画完再回）。 */
function answerReads(pane: Pane) {
  for (const id of pane.reads.splice(0)) {
    post({ kind: "text", pane: pane.id, id, text: pane.renderer?.text() ?? "" });
  }
}

/** 一个绘制批次：画全部有新内容的窗格，等 GPU 做完后逐个报耗时。 */
function drawAll() {
  scheduled = false;
  const begin = performance.now();
  lastDraw = begin;
  const drawn: Drawn[] = [];
  for (const pane of panes.values()) {
    if (!pane.dirty) continue;
    pane.dirty = false;
    const result = drawPane(pane);
    if (result) drawn.push(result);
    answerReads(pane);
  }
  if (!drawn.length) return;
  void settleBatch(drawn, begin);
}

async function settleBatch(drawn: readonly Drawn[], begin: number) {
  const shared = await device?.catch(() => undefined);
  // WebGPU 窗格共用一个设备，等一次就够；WebGL2 窗格各自一个设备（提交即同步，等待立即兑现）。
  if (shared) await shared.gpuIdle();
  else await Promise.all(drawn.map(({ target }) => target.gpuIdle()));
  const gpuMs = performance.now() - begin;
  const deviceError = shared?.takeError();
  for (const item of drawn) {
    const { pane, target } = item;
    if (!panes.has(pane.id)) continue;
    const error = deviceError ?? (shared ? undefined : target.takeError());
    if (error) {
      fail(pane, new Error(`GPU 报错：${error}`));
      continue;
    }
    if (!pane.report) continue;
    post({
      kind: "rendered",
      pane: pane.id,
      seq: item.seq,
      frames: item.frames,
      applyMs: item.applyMs,
      renderMs: item.renderMs,
      gpuMs,
    });
  }
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  if (performance.now() - lastDraw >= IMMEDIATE_AFTER_MS) setTimeout(drawAll, 0);
  else nextFrame(drawAll);
}

function markDirty(pane: Pane) {
  pane.dirty = true;
  schedule();
}

async function createRenderer(canvas: OffscreenCanvas): Promise<WebRenderer> {
  const shared = await ensureDevice();
  return shared ? shared.pane(canvas) : WebRenderer.createWebgl2(canvas);
}

async function open(pane: Pane, canvas: OffscreenCanvas) {
  let renderer: WebRenderer;
  try {
    renderer = await createRenderer(canvas);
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

function close(pane: Pane) {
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
    if (target.backend() === "webgpu") target.setCanvas(new OffscreenCanvas(1, 1));
    else target.resize(1, 1);
  } catch (error) {
    fail(pane, error);
  }
}

function handle(request: RendererRequest) {
  switch (request.kind) {
    case "init":
      preference = request.backend;
      // 一开始就建设备、选后端：主线程等后端定了才建画布（WebGPU 换画布、WebGL2 改尺寸）。
      ensureDevice().catch((error: unknown) => {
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
        reads: [],
      };
      panes.set(pane.id, pane);
      void open(pane, request.canvas);
      return;
    }
  }
  const pane = panes.get(request.pane);
  if (!pane) return;
  pane.received += 1;
  switch (request.kind) {
    case "canvas":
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
    case "overlay":
      pane.pending.push(request.overlay);
      markDirty(pane);
      return;
    case "close":
      close(pane);
      return;
    case "read":
      pane.reads.push(request.id);
      if (!pane.dirty) answerReads(pane);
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
