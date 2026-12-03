// 单画布的主线程一侧（ADR-0028，SIGO-286）：主区全部窗格画在同一块画布、同一个 GPU 上下文上。
// - 画布：一块 `<canvas>` 铺在调用方给的容器左上角，pointer-events: none，窗格之外透明。像素尺寸按「容器与屏幕
//   中较大者，取整到 256 CSS 像素」定，只在变大或 DPR 变了时换（WebGPU 换画布、WebGL2 改尺寸）：拖窗口、拖分隔线时
//   画布从不改尺寸，不会出现 CSS 尺寸与像素尺寸对不上的拉伸帧。
// - 布局：调用方（工作台的布局引擎）每次重排整份给出这一帧要画的窗格与位置，渲染模块收到即画；不在其中的窗格照常
//   收内容、不画。
// - 窗格：每个窗格一个渲染器（满足 @sigo/terminal-view 的 ExternalTerminalRenderer），attach 时不建画布，只在容器里
//   放一块透明的占位画布（与格子同尺寸，供页面按元素找窗格、截图裁切）。内容直接读屏幕 SAB（ADR-0028）。
import { HEADER } from "@sigo/terminal-vt/screen";

import { registerAttached } from "./attached.ts";
import type { PaneSink } from "./attached.ts";
import type {
  RenderedEvent,
  TerminalRenderer,
  TerminalRendererEvent,
  TerminalRendererLook,
  TerminalRendererOptions,
  TerminalRendererStatus,
} from "./client-types.ts";
import type {
  RendererBackend,
  RendererEvent,
  RendererLook,
  RendererRequest,
  SurfacePlacement,
} from "./contract.ts";
import { watchDevicePixelRatio } from "./dpr.ts";
import { pageFontFaces } from "./fonts.ts";

/** CSS 像素矩形（相对单画布的容器）。 */
export interface SurfaceRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** 一个窗格这一帧画在哪：裁剪区（窗格视口），格子原点相对裁剪区的位置（CSS 像素）。 */
export interface SurfacePane {
  readonly renderer: TerminalRenderer;
  readonly clip: SurfaceRect;
  readonly origin: { readonly x: number; readonly y: number };
}

export interface SurfaceLayout {
  /** 容器的 CSS 尺寸（画布至少这么大）。 */
  readonly width: number;
  readonly height: number;
  readonly panes: readonly SurfacePane[];
}

export interface TerminalRendererSurface {
  /** 画布放进容器（容器要是定位元素）。只能调一次。 */
  attach(container: HTMLElement): void;
  /** 在这块画面上开一个窗格的渲染器。 */
  createRenderer(options?: TerminalRendererOptions): TerminalRenderer;
  /** 整份给出这一帧要画的窗格与位置，渲染模块收到即画；返回这次布局的序号。 */
  layout(frame: SurfaceLayout): number;
  /** 画面画完序号 ≥ seq 的布局时兑现（带这一帧的绘制耗时）；画面释放时拒绝。 */
  whenPresented(seq: number): Promise<{ seq: number; drawMs: number }>;
  /** 渲染模块跑在哪：渲染 Worker（默认）或主线程。 */
  readonly thread: "worker" | "main";
  dispose(): void;
}

/** 画布 CSS 尺寸取整的粒度：容器变大一点不换画布。 */
const CANVAS_STEP = 256;

export interface SurfaceWiring {
  readonly surface: number;
  readonly thread: "worker" | "main";
  readonly backend: Promise<RendererBackend | undefined>;
  post(request: RendererRequest, transfer?: Transferable[]): void;
  nextPane(): number;
  loadLocalFonts(family: string): Promise<void>;
  register(pane: number, sink: PaneSink): void;
  unregister(pane: number): void;
  onPresented(listener: (event: Extract<RendererEvent, { kind: "presented" }>) => void): void;
}

function roundUp(value: number) {
  return Math.max(CANVAS_STEP, Math.ceil(value / CANVAS_STEP) * CANVAS_STEP);
}

export function openSurface(wiring: SurfaceWiring): TerminalRendererSurface {
  const { surface } = wiring;
  let container: HTMLElement | undefined;
  let canvas: HTMLCanvasElement | undefined;
  /** 画布当前的 CSS 尺寸与 DPR（像素 = CSS × DPR）。 */
  let size: { width: number; height: number; dpr: number } | undefined;
  let backend: RendererBackend | undefined;
  let opened = false;
  let disposed = false;
  let seq = 0;
  let presented = 0;
  let latest: SurfaceLayout | undefined;
  const queued: { request: RendererRequest; transfer: Transferable[] }[] = [];
  const waiters: {
    seq: number;
    resolve(value: { seq: number; drawMs: number }): void;
    reject(error: Error): void;
  }[] = [];
  const ids = new WeakMap<TerminalRenderer, number>();

  const send = (request: RendererRequest, transfer: Transferable[] = []) => {
    if (disposed) return;
    if (opened) wiring.post(request, transfer);
    else queued.push({ request, transfer });
  };

  wiring.onPresented((event) => {
    presented = Math.max(presented, event.seq);
    for (let index = waiters.length - 1; index >= 0; index -= 1) {
      const waiter = waiters[index];
      if (!waiter || waiter.seq > presented) continue;
      waiters.splice(index, 1);
      waiter.resolve({ seq: event.seq, drawMs: event.drawMs });
    }
  });

  /** 新建一块画布挂进容器；WebGPU 时交给渲染模块（Worker 里是转出来的 OffscreenCanvas）。 */
  function freshCanvas(width: number, height: number, dpr: number) {
    const next = document.createElement("canvas");
    next.width = Math.round(width * dpr);
    next.height = Math.round(height * dpr);
    next.dataset.terminalSurface = "";
    Object.assign(next.style, {
      position: "absolute",
      left: "0",
      top: "0",
      width: `${width}px`,
      height: `${height}px`,
      pointerEvents: "none",
      zIndex: "1",
    } satisfies Partial<CSSStyleDeclaration>);
    canvas?.remove();
    container?.prepend(next);
    canvas = next;
    return wiring.thread === "main" ? next : next.transferControlToOffscreen();
  }

  /** 画布至少要盖住容器：变大或 DPR 变了才换。 */
  function ensureCanvas(width: number, height: number) {
    if (!container || !backend || disposed) return;
    const dpr = window.devicePixelRatio || 1;
    const wanted = {
      width: roundUp(Math.max(width, window.screen?.width ?? 0)),
      height: roundUp(Math.max(height, window.screen?.height ?? 0)),
    };
    if (size && size.dpr === dpr && size.width >= width && size.height >= height) return;
    const next = {
      width: Math.max(wanted.width, size?.dpr === dpr ? size.width : 0),
      height: Math.max(wanted.height, size?.dpr === dpr ? size.height : 0),
      dpr,
    };
    if (!canvas) {
      const target = freshCanvas(next.width, next.height, dpr);
      wiring.post(
        { kind: "surface", surface, canvas: target },
        target instanceof OffscreenCanvas ? [target] : [],
      );
      opened = true;
      for (const { request, transfer } of queued.splice(0)) wiring.post(request, transfer);
    } else if (backend === "webgl2") {
      // GL 上下文跟画布绑定：不换画布，改像素尺寸（CSS 尺寸跟着改）。
      Object.assign(canvas.style, { width: `${next.width}px`, height: `${next.height}px` });
      send({
        kind: "surfaceResize",
        surface,
        width: Math.round(next.width * dpr),
        height: Math.round(next.height * dpr),
      });
    } else {
      const target = freshCanvas(next.width, next.height, dpr);
      send(
        { kind: "surfaceCanvas", surface, canvas: target },
        target instanceof OffscreenCanvas ? [target] : [],
      );
    }
    size = next;
  }

  function applyLayout(frame: SurfaceLayout) {
    ensureCanvas(frame.width, frame.height);
    const dpr = size?.dpr ?? (window.devicePixelRatio || 1);
    const panes: SurfacePlacement[] = [];
    for (const { renderer, clip, origin } of frame.panes) {
      const pane = ids.get(renderer);
      if (pane === undefined) continue;
      // 边按设备像素取整：与布局引擎给 DOM 卡片的边一致。
      const x0 = Math.round(clip.x * dpr);
      const y0 = Math.round(clip.y * dpr);
      const x1 = Math.round((clip.x + clip.width) * dpr);
      const y1 = Math.round((clip.y + clip.height) * dpr);
      panes.push({
        pane,
        x: x0,
        y: y0,
        width: Math.max(0, x1 - x0),
        height: Math.max(0, y1 - y0),
        originX: Math.round(origin.x * dpr),
        originY: Math.round(origin.y * dpr),
      });
    }
    send({ kind: "layout", surface, seq, panes });
  }

  void wiring.backend.then((chosen) => {
    backend = chosen;
    if (!chosen || disposed) return;
    if (latest) applyLayout(latest);
  });
  const stopWatchingDpr = watchDevicePixelRatio(() => {
    if (latest) applyLayout(latest);
  });

  return {
    thread: wiring.thread,
    attach(target) {
      if (container) throw new Error("单画布已放进容器");
      container = target;
      if (latest) applyLayout(latest);
    },
    createRenderer(options = {}) {
      const pane = wiring.nextPane();
      const renderer = openSurfacePane({
        pane,
        surface,
        options,
        backend: wiring.backend,
        send,
        loadLocalFonts: (family) => wiring.loadLocalFonts(family),
        register: (sink) => wiring.register(pane, sink),
        unregister: () => wiring.unregister(pane),
      });
      ids.set(renderer, pane);
      return renderer;
    },
    layout(frame) {
      seq += 1;
      latest = frame;
      applyLayout(frame);
      return seq;
    },
    whenPresented(target) {
      if (disposed) return Promise.reject(new Error("单画布已释放"));
      if (presented >= target) return Promise.resolve({ seq: presented, drawMs: 0 });
      return new Promise((resolve, reject) => waiters.push({ seq: target, resolve, reject }));
    },
    dispose() {
      if (disposed) return;
      if (opened) wiring.post({ kind: "surfaceClose", surface });
      disposed = true;
      stopWatchingDpr();
      canvas?.remove();
      canvas = undefined;
      for (const waiter of waiters.splice(0)) waiter.reject(new Error("单画布已释放"));
    },
  };
}

/** status 兑现之前的占位。 */
function ignoreStatus(_status: TerminalRendererStatus) {}

interface SurfacePaneWiring {
  readonly pane: number;
  readonly surface: number;
  readonly options: TerminalRendererOptions;
  readonly backend: Promise<RendererBackend | undefined>;
  send(request: RendererRequest, transfer?: Transferable[]): void;
  loadLocalFonts(family: string): Promise<void>;
  register(sink: PaneSink): void;
  unregister(): void;
}

/** 单画布上的一个窗格：没有自己的画布，外观、图层与屏幕 SAB 都带窗格号交给渲染模块。 */
function openSurfacePane(wiring: SurfacePaneWiring): TerminalRenderer {
  const { pane, options } = wiring;
  let container: HTMLElement | undefined;
  let marker: HTMLCanvasElement | undefined;
  let appliedLook: TerminalRendererLook | undefined;
  let lastLook: TerminalRendererLook | undefined;
  let fontFamily: string | undefined;
  let fonts: RendererLook["fonts"] = [];
  let disposed = false;
  let failure: Error | undefined;
  let sent = 0;
  /** 挂着的屏幕 SAB（读帧号用：whenRendered 要等到这一帧画上）。 */
  let screenWords: Int32Array | undefined;
  let lastRendered: RenderedEvent | undefined;
  let nextRead = 0;
  const reads = new Map<number, (text: string) => void>();
  const waiters: {
    target: number;
    /** 要画上的屏幕 SAB 帧号；没挂屏幕时 -1。 */
    screen: number;
    detach(): void;
    resolve(event: RenderedEvent): void;
    reject(error: Error): void;
  }[] = [];
  let settle: (status: TerminalRendererStatus) => void = ignoreStatus;
  const status = new Promise<TerminalRendererStatus>((resolve) => {
    settle = resolve;
  });

  const send = (request: RendererRequest, transfer: Transferable[] = []) => {
    if (disposed) return;
    if (request.kind !== "read") sent += 1;
    wiring.send(request, transfer);
  };
  send({ kind: "openOnSurface", pane, surface: wiring.surface, report: options.report ?? false });

  const settleWaiters = () => {
    for (let index = waiters.length - 1; index >= 0; index -= 1) {
      const waiter = waiters[index];
      if (!waiter) continue;
      if (failure) waiter.reject(failure);
      else if (
        lastRendered &&
        lastRendered.seq >= waiter.target &&
        lastRendered.screen >= waiter.screen
      )
        waiter.resolve(lastRendered);
      else continue;
      waiter.detach();
      waiters.splice(index, 1);
    }
  };

  function reportFailure(error: Error) {
    failure = error;
    for (const resolve of reads.values()) resolve("");
    reads.clear();
    settleWaiters();
  }

  wiring.register({
    onEvent(message) {
      if (message.kind === "text") {
        reads.get(message.id)?.(message.text);
        reads.delete(message.id);
        return;
      }
      let event: TerminalRendererEvent | undefined;
      if (message.kind === "ready") {
        event = { kind: "ready" };
        settle({ kind: "ready" });
      } else if (message.kind === "unavailable") {
        event = { kind: "unavailable", reason: message.reason };
        settle(event);
        reportFailure(new Error(`渲染器不可用：${message.reason}`));
      } else if (message.kind === "error") {
        event = { kind: "error", message: message.message };
        reportFailure(new Error(message.message));
      } else if (message.kind === "rendered") {
        const { pane: _pane, kind: _kind, ...rest } = message;
        lastRendered = { kind: "rendered", ...rest };
        event = lastRendered;
      }
      settleWaiters();
      if (event) options.onEvent?.(event);
    },
  });

  const configure = (look: TerminalRendererLook) => {
    lastLook = look;
    if (!container || disposed) return;
    if (marker) {
      marker.style.width = `${look.cols * look.cellWidth}px`;
      marker.style.height = `${look.rows * look.cellHeight}px`;
    }
    if (look.fontFamily !== fontFamily) {
      fontFamily = look.fontFamily;
      fonts = pageFontFaces(look.fontFamily);
      void wiring.loadLocalFonts(look.fontFamily);
    }
    appliedLook = look;
    const { cols: _cols, rows: _rows, ...rest } = look;
    send({ kind: "look", pane, look: { ...rest, fonts } });
  };

  let stopWatchingDpr: (() => void) | undefined;
  void wiring.backend.then((chosen) => {
    if (!chosen && !disposed) settle({ kind: "unavailable", reason: "没有 WebGPU，也没有 WebGL2" });
  });

  const renderer: TerminalRenderer = {
    status,
    attach(target) {
      if (container || disposed) throw new Error("渲染器已接过容器");
      container = target;
      registerAttached(target, renderer);
      // 占位画布：透明、与格子同尺寸。页面按元素找窗格（读屏文字、截图裁切）、样式按「视口里有画布」显示视口。
      // 用 opacity 而不是 visibility：占位仍算「可见」、能接指针（与原来每窗格一块画布时一样，SIGO-295）。
      marker = document.createElement("canvas");
      marker.width = 1;
      marker.height = 1;
      marker.dataset.surfacePane = "";
      Object.assign(marker.style, { display: "block", opacity: "0" });
      target.replaceChildren(marker);
      stopWatchingDpr = watchDevicePixelRatio((dpr) => {
        if (lastLook && lastLook.dpr !== dpr) configure({ ...lastLook, dpr });
      });
      if (lastLook) configure(lastLook);
    },
    configure,
    overlay(state) {
      send({ kind: "overlay", pane, overlay: state });
    },
    release() {},
    attachScreen(buffer) {
      screenWords = buffer ? new Int32Array(buffer) : undefined;
      send({ kind: "screen", pane, buffer });
    },
    get appearance() {
      return appliedLook;
    },
    whenRendered(signal) {
      return new Promise<RenderedEvent>((resolve, reject) => {
        if (!options.report) {
          reject(new Error("whenRendered 需要 report: true"));
          return;
        }
        if (signal?.aborted) return reject(signal.reason);
        const waiter = {
          target: sent,
          screen: screenWords ? Atomics.load(screenWords, HEADER.frame) : -1,
          resolve,
          reject,
          detach: () => signal?.removeEventListener("abort", abort),
        };
        function abort() {
          const index = waiters.indexOf(waiter);
          if (index >= 0) waiters.splice(index, 1);
          reject(signal?.reason);
        }
        signal?.addEventListener("abort", abort, { once: true });
        waiters.push(waiter);
        settleWaiters();
      });
    },
    readText() {
      if (disposed || failure) return Promise.resolve("");
      const id = nextRead;
      nextRead += 1;
      return new Promise<string>((resolve) => {
        reads.set(id, resolve);
        send({ kind: "read", pane, id });
      });
    },
    dispose() {
      if (disposed) return;
      send({ kind: "close", pane });
      disposed = true;
      wiring.unregister();
      stopWatchingDpr?.();
      marker?.remove();
      failure = new Error("渲染器已释放");
      settleWaiters();
      for (const resolve of reads.values()) resolve("");
      reads.clear();
      settle({ kind: "unavailable", reason: "渲染器已释放" });
    },
  };
  return renderer;
}
