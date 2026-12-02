import type {
  RenderedEvent,
  TerminalRenderer,
  TerminalRendererEvent,
  TerminalRendererLook,
  TerminalRendererOptions,
  TerminalRendererStatus,
} from "./client-types.ts";
// 单个窗格的渲染器（主线程一侧）：在视图给的容器里建画布、按外观定像素尺寸，画布、外观、差分帧都带窗格号
// 经渲染宿主发给共用的 Worker；Worker 回来的事件按窗格号分到这里。
import type { RendererBackend, RendererEvent, RendererLook, RendererRequest } from "./contract.ts";
import { watchDevicePixelRatio } from "./dpr.ts";
import { pageFontFaces } from "./fonts.ts";
import { GridCover } from "./grid-cover.ts";

/** 容器 → 画在里面的渲染器（开发埋点按页面元素找窗格）。 */
const attached = new WeakMap<Element, TerminalRenderer>();

/**
 * 读某个终端视图画上的屏幕文字：`element` 是画布或装画布的容器。不是新渲染器的画面时返回 undefined。
 * 常驻开发埋点（工作台挂在 `window.sigoTerminalHost.screenText`）：验收读画面不再靠拦截 2D 画布的 fillText。
 */
export function readTerminalRendererText(element: Element): Promise<string | undefined> {
  const renderer =
    attached.get(element) ?? (element.parentElement && attached.get(element.parentElement));
  return renderer ? renderer.readText() : Promise.resolve(undefined);
}

/** 登记容器上的渲染器（单画布的窗格也经这里，SIGO-286）。 */
export function registerAttached(element: Element, renderer: TerminalRenderer): void {
  attached.set(element, renderer);
}

/** 窗格在宿主里登记的回调。 */
export interface PaneSink {
  onEvent(event: RendererEvent): void;
}

/** status 兑现之前的占位。 */
function ignoreStatus(_status: TerminalRendererStatus) {}

export interface PaneWiring {
  readonly pane: number;
  readonly options: Omit<TerminalRendererOptions, "host">;
  readonly backend: Promise<RendererBackend | undefined>;
  post(request: RendererRequest, transfer?: Transferable[]): void;
  loadLocalFonts(family: string): Promise<void>;
  register(sink: PaneSink): void;
  unregister(): void;
}

/** Worker 事件 → 交给窗格使用方的事件（去掉窗格号）。 */
function toPaneEvent(message: RendererEvent): TerminalRendererEvent | undefined {
  switch (message.kind) {
    case "ready":
      return { kind: "ready" };
    case "unavailable":
      return { kind: "unavailable", reason: message.reason };
    case "error":
      return { kind: "error", message: message.message };
    case "rendered": {
      const { pane: _pane, ...rest } = message;
      return rest;
    }
    case "captured":
    case "backend":
    case "text":
    case "presented":
      return undefined;
  }
}

/** 在宿主上开一个窗格：画布、外观、差分帧都带窗格号发给共用的 Worker。 */
export function openPane(wiring: PaneWiring): TerminalRenderer {
  const { pane, options } = wiring;
  let container: HTMLElement | undefined;
  let canvas: HTMLCanvasElement | undefined;
  /** 画布当前的像素尺寸（WebGL2 下由 Worker 改宽高，主线程的画布元素读不到）。 */
  let pixels: { width: number; height: number } | undefined;
  const cover = new GridCover();
  let generation = 0;
  let captureInFlight: number | undefined;
  let cancelPresentation: (() => void) | undefined;
  let nextCapture: (() => void) | undefined;
  function releaseCapture() {
    captureInFlight = undefined;
    if (container) delete container.dataset.gridPeakPixels;
  }
  let committing: (() => void) | undefined;
  const waitingForPixels = () => !!committing || canvas?.style.visibility === "hidden";
  let opened = false;
  let appliedLook: TerminalRendererLook | undefined;
  let lastLook: TerminalRendererLook | undefined;
  let disposed = false;
  /** 宿主选定的后端；兑现之前不建画布（WebGPU 换画布、WebGL2 改尺寸，两种做法要先知道是哪种）。 */
  let backend: RendererBackend | undefined;
  let backendKnown = false;
  /** 交给 Worker 的画面更新序号，与 rendered 事件的 seq 对照。 */
  let sent = 0;
  let lastRendered: RenderedEvent | undefined;
  let failure: Error | undefined;
  const waiters: {
    target: number;
    detach(): void;
    resolve(event: RenderedEvent): void;
    reject(error: Error): void;
  }[] = [];
  let nextRead = 0;
  const reads = new Map<number, (text: string) => void>();
  const pendingReads = new Set<number>();
  let fontFamily: string | undefined;
  let fonts: RendererLook["fonts"] = [];
  let stopWatchingDpr: (() => void) | undefined;
  /** 窗格开出来（open）之前要发的消息。 */
  const queued: { request: RendererRequest; transfer: Transferable[] }[] = [];
  let settle: (status: TerminalRendererStatus) => void = ignoreStatus;
  const status = new Promise<TerminalRendererStatus>((resolve) => {
    settle = resolve;
  });

  const post = (request: RendererRequest, transfer: Transferable[] = []) => {
    // 回读只等已有画面，不产生新的绘制回执。
    if (request.kind !== "read") sent += 1;
    wiring.post(request, transfer);
  };

  const send = (request: RendererRequest, transfer: Transferable[] = []) => {
    if (disposed) return;
    if (opened) post(request, transfer);
    else queued.push({ request, transfer });
  };

  const settleWaiters = () => {
    for (let index = waiters.length - 1; index >= 0; index -= 1) {
      const waiter = waiters[index];
      if (!waiter) continue;
      if (failure) waiter.reject(failure);
      else if (!waitingForPixels() && lastRendered && lastRendered.seq >= waiter.target)
        waiter.resolve(lastRendered);
      else continue;
      waiter.detach();
      waiters.splice(index, 1);
    }
  };

  function cancelGrid() {
    if (!committing) return;
    generation++;
    nextCapture = undefined;
    committing = undefined;
    cancelPresentation?.();
    if (canvas) canvas.style.visibility = "";
    for (const resolve of reads.values()) resolve("");
    reads.clear();
    pendingReads.clear();
    for (const waiter of waiters.splice(0)) {
      waiter.detach();
      waiter.reject(new Error("网格交接已取消"));
    }
  }

  function reportFailure(error: Error) {
    failure = error;
    cancelGrid();
    releaseCapture();
    for (const resolve of reads.values()) resolve("");
    reads.clear();
    pendingReads.clear();
    settleWaiters();
  }

  function presentCapture(message: Extract<RendererEvent, { kind: "captured" }>) {
    const { bitmap } = message;
    const finish = () => {
      if (captureInFlight === message.generation) cancelPresentation = undefined;
      try {
        if (generation !== message.generation || !committing || !cover.active || !canvas || !pixels)
          return;
        if (bitmap.width !== pixels.width || bitmap.height !== pixels.height)
          throw new Error("网格交接位图与目标尺寸不一致");
        cover.present(bitmap, canvas);
        const commit = committing;
        committing = undefined;
        commit();
        settleWaiters();
        for (const id of pendingReads) send({ kind: "read", pane, id });
        pendingReads.clear();
      } catch (error) {
        const reason = error instanceof Error ? error : new Error(String(error));
        reportFailure(reason);
        options.onEvent?.({ kind: "error", message: reason.message });
      } finally {
        bitmap.close();
        if (captureInFlight === message.generation) {
          releaseCapture();
          const next = nextCapture;
          nextCapture = undefined;
          next?.();
        }
      }
    };
    if (!canvas || generation !== message.generation || !committing) {
      finish();
      return;
    }
    // Electron 可以先读到新 backing，再把它交给窗口合成器。让新画布先在旧屏背后绘制，
    // 此时 Host 的后续差分与命中几何仍停在旧屏。只在一次提交中切换到新像素和新网格。
    canvas.style.visibility = "";
    let frames = 0;
    let handle = requestAnimationFrame(function composite() {
      if (++frames < 3) handle = requestAnimationFrame(composite);
      else finish();
    });
    cancelPresentation = () => {
      cancelAnimationFrame(handle);
      finish();
    };
  }

  wiring.register({
    onEvent(message) {
      if (message.kind === "captured") return presentCapture(message);
      if (message.kind === "text") {
        if (waitingForPixels()) {
          pendingReads.add(message.id);
          return;
        }
        reads.get(message.id)?.(message.text);
        reads.delete(message.id);
        return;
      }
      const event = toPaneEvent(message);
      if (!event) return;
      if (event.kind === "ready") settle({ kind: "ready" });
      if (event.kind === "unavailable") {
        settle({ kind: "unavailable", reason: event.reason });
        reportFailure(new Error(`渲染器不可用：${event.reason}`));
      }
      if (event.kind === "error") reportFailure(new Error(event.message));
      if (event.kind === "rendered") lastRendered = event;
      settleWaiters();
      options.onEvent?.(event);
    },
  });

  const open = (offscreen: OffscreenCanvas) => {
    post({ kind: "open", pane, canvas: offscreen, report: options.report ?? false }, [offscreen]);
    opened = true;
    for (const { request, transfer } of queued.splice(0)) post(request, transfer);
  };

  /** 新建一块画布挂进容器，返回转成的 OffscreenCanvas。 */
  const freshCanvas = (width: number, height: number) => {
    const next = document.createElement("canvas");
    next.width = width;
    next.height = height;
    next.style.display = "block";
    if (cover.active) {
      canvas?.remove();
      container?.prepend(next);
      if (committing) next.style.visibility = "hidden";
    } else container?.replaceChildren(next);
    canvas = next;
    pixels = { width, height };
    return next.transferControlToOffscreen();
  };

  /** 按外观定画布：CSS 尺寸每次都跟上；像素尺寸变了 WebGPU 换一块新画布，WebGL2 让 Worker 改尺寸。 */
  const placeCanvas = (look: TerminalRendererLook, reserved: boolean) => {
    if (!container || !backendKnown || disposed) return;
    const width = Math.max(1, Math.round(look.cols * look.cellWidth * look.dpr));
    const height = Math.max(1, Math.round(look.rows * look.cellHeight * look.dpr));
    const changing = !pixels || pixels.width !== width || pixels.height !== height;
    if (
      changing &&
      !reserved &&
      options.allowCanvas &&
      !options.allowCanvas(width, height, () => {
        if (!disposed && lastLook) configure(lastLook);
      })
    )
      return false;
    if (!canvas) {
      const offscreen = freshCanvas(width, height);
      if (opened) send({ kind: "canvas", pane, canvas: offscreen }, [offscreen]);
      else open(offscreen);
    } else if (pixels?.width !== width || pixels.height !== height) {
      if (backend === "webgl2") {
        pixels = { width, height };
        send({ kind: "resize", pane, width, height });
      } else {
        const offscreen = freshCanvas(width, height);
        send({ kind: "canvas", pane, canvas: offscreen }, [offscreen]);
      }
    }
    if (canvas) {
      // 转给 WebGL2 Worker 后，元素的 width/height 可能仍是旧值，预算读取实际 backing 尺寸。
      if (changing && options.allowCanvas) {
        canvas.dataset.backingWidth = String(width);
        canvas.dataset.backingHeight = String(height);
      }
      canvas.style.width = `${look.cols * look.cellWidth}px`;
      canvas.style.height = `${look.rows * look.cellHeight}px`;
    }
  };

  void wiring.backend.then((chosen) => {
    backend = chosen;
    backendKnown = true;
    if (disposed) return;
    if (!chosen) {
      // 宿主不可用：Worker 已经（或将会）报 unavailable；这里兜底，免得 status 一直悬着。
      settle({ kind: "unavailable", reason: "没有 WebGPU，也没有 WebGL2" });
      return;
    }
    if (lastLook) configure(lastLook);
  });

  const configure = (look: TerminalRendererLook, reserved = false) => {
    lastLook = look;
    if (!container || !backend || disposed || placeCanvas(look, reserved) === false) return;
    if (look.fontFamily !== fontFamily) {
      fontFamily = look.fontFamily;
      fonts = pageFontFaces(look.fontFamily);
      void wiring.loadLocalFonts(look.fontFamily);
    }
    appliedLook = look;
    const { cols: _cols, rows: _rows, ...rest } = look;
    send({ kind: "look", pane, look: { ...rest, fonts } });
  };

  const renderer: TerminalRenderer = {
    status,
    attach(target) {
      if (container || disposed) throw new Error("渲染器已接过容器");
      container = target;
      attached.set(target, renderer);
      // DPR 变了（跨屏、缩放）：按新 DPR 重定画布像素尺寸并重新光栅，不等视图下一次推外观。
      stopWatchingDpr = watchDevicePixelRatio((dpr) => {
        if (lastLook && lastLook.dpr !== dpr) configure({ ...lastLook, dpr });
      });
      if (lastLook) configure(lastLook);
    },
    configure(look) {
      if (!committing) configure(look);
    },
    prepareGrid(cols, rows, snapshot, commit, overlay) {
      if (!canvas || !pixels || !container || !appliedLook || disposed) return false;
      const look = { ...appliedLook, cols, rows };
      const current = ++generation;
      committing = commit;
      cover.retain();
      const prepare = () => {
        if (disposed || current !== generation || !canvas || !pixels || !container) return;
        if (captureInFlight !== undefined) {
          nextCapture = prepare;
          return;
        }
        const width = Math.max(1, Math.round(cols * look.cellWidth * look.dpr));
        const height = Math.max(1, Math.round(rows * look.cellHeight * look.dpr));
        // 交接峰值包括旧屏、候选 backing 和 Worker 返回的成帧位图，收缩时也要能拷贝旧屏。
        const old = pixels.width * pixels.height;
        const candidate = width * height;
        const peak = old + Math.max(cover.pixels || old, candidate) + 2 * candidate;
        const extra = peak - old - cover.pixels;
        if (options.allowCanvas && !options.allowCanvas(width, height, prepare, extra))
          return "blocked" as const;
        captureInFlight = current;
        if (options.allowCanvas) container.dataset.gridPeakPixels = String(peak);
        try {
          cover.hold(container, canvas, pixels);
          canvas.style.visibility = "hidden";
          configure(look, true);
          send({ kind: "frame", pane, frame: snapshot }, [snapshot]);
          if (overlay) send({ kind: "overlay", pane, overlay });
          send({ kind: "capture", pane, generation: current });
        } catch (error) {
          const reason = error instanceof Error ? error : new Error(String(error));
          reportFailure(reason);
          options.onEvent?.({ kind: "error", message: reason.message });
        }
      };
      return prepare() ?? true;
    },
    cancelGrid,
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
    pushFrame(frame) {
      if (canvas && cover.active) cover.releaseIfOpaque(canvas);
      send({ kind: "frame", pane, frame }, [frame]);
    },
    attachScreen(buffer) {
      if (canvas && cover.active) cover.releaseIfOpaque(canvas);
      send({ kind: "screen", pane, buffer });
    },
    readText() {
      if (disposed || failure) return Promise.resolve("");
      const id = nextRead;
      nextRead += 1;
      return new Promise<string>((resolve) => {
        reads.set(id, resolve);
        if (waitingForPixels()) pendingReads.add(id);
        else send({ kind: "read", pane, id });
      });
    },
    overlay(state) {
      if (!waitingForPixels()) send({ kind: "overlay", pane, overlay: state });
    },
    release() {
      if (!canvas || disposed) return;
      generation++;
      cancelPresentation?.();
      releaseCapture();
      nextCapture = undefined;
      committing = undefined;
      cover.release();
      for (const id of pendingReads) {
        reads.get(id)?.("");
        reads.delete(id);
      }
      pendingReads.clear();
      send({ kind: "release", pane });
      canvas.remove();
      canvas = undefined;
      pixels = undefined;
      appliedLook = undefined;
    },
    dispose() {
      if (disposed) return;
      if (opened) post({ kind: "close", pane });
      disposed = true;
      generation++;
      cancelPresentation?.();
      releaseCapture();
      nextCapture = undefined;
      cover.release();
      committing = undefined;
      appliedLook = undefined;
      wiring.unregister();
      stopWatchingDpr?.();
      failure = new Error("渲染器已释放");
      settleWaiters();
      for (const resolve of reads.values()) resolve("");
      reads.clear();
      queued.length = 0;
      canvas?.remove();
      settle({ kind: "unavailable", reason: "渲染器已释放" });
    },
  };
  return renderer;
}
