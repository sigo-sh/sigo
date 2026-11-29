// 主线程一侧（React-free）：在视图给的容器里建画布并交给渲染 Worker，转交外观与 Host 的差分帧。主线程不参与绘制。
// 形状满足 @sigo/terminal-view 的 `ExternalTerminalRenderer`（attach / configure），由使用方把它交给终端视图。
//
// 画布像素尺寸由主线程在转交前定好，Worker 从不改它：WebKit 里 Worker 改 OffscreenCanvas 尺寸后 WebGPU 画面
// 不再上屏（实测 Playwright WebKit 27.2，改尺寸前后重新 configure 都不行）。尺寸变了就换一块新画布。
import { rendererEventSchema } from "./contract.ts";
import type { RendererEvent, RendererLook, RendererOverlay, RendererRequest } from "./contract.ts";
import { pageFontFaces } from "./fonts.ts";
import { readLocalFonts } from "./local-fonts.ts";

export type { RendererEvent, RendererLook, RendererOverlay } from "./contract.ts";

/** 一帧的耗时报告。 */
export type RenderedEvent = Extract<RendererEvent, { kind: "rendered" }>;

/** 视图交来的外观：Worker 要的外观（字体文件除外，client 自己从页面样式表收集）加网格行列（定画布尺寸）。 */
export type TerminalRendererLook = Omit<RendererLook, "fonts"> & {
  readonly cols: number;
  readonly rows: number;
};

export type TerminalRendererStatus =
  | { readonly kind: "ready" }
  | { readonly kind: "unavailable"; readonly reason: string };

export interface TerminalRendererOptions {
  /** 每画一帧报一次耗时（`rendered` 事件）；性能门禁与开发面板用，默认关。 */
  readonly report?: boolean;
  /** Worker 发来的每个事件（已校验）。 */
  readonly onEvent?: (event: RendererEvent) => void;
  /** 建 Worker；默认用包内的 worker.js。测试从源码跑时传入指向 worker.ts 的工厂。 */
  readonly createWorker?: () => Worker;
}

/**
 * 跟踪 devicePixelRatio：窗口拖到另一块 DPR 不同的屏幕、或浏览器缩放时，`(resolution: Ndppx)` 媒体查询
 * 不再匹配，回调一次并换成新 DPR 的查询。返回停止跟踪的函数。
 */
export function watchDevicePixelRatio(onChange: (dpr: number) => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  let query: MediaQueryList | undefined;
  const listen = () => {
    query?.removeEventListener("change", changed);
    query = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    query.addEventListener("change", changed);
  };
  function changed() {
    listen();
    onChange(window.devicePixelRatio || 1);
  }
  listen();
  return () => query?.removeEventListener("change", changed);
}

export interface TerminalRenderer {
  /** 在容器里建画布（转成 OffscreenCanvas 交给 Worker）；画布在第一次 configure 时按尺寸建出。只能调一次。 */
  attach(container: HTMLElement): void;
  configure(look: TerminalRendererLook): void;
  /** 交互图层（SIGO-185）：与差分帧按发送顺序应用（结构化克隆，调用方可以继续持有）。 */
  overlay(state: RendererOverlay): void;
  /** 转交一份差分帧（ArrayBuffer 被转移，调用方之后不能再用它）。 */
  pushFrame(frame: ArrayBuffer): void;
  /** Worker 建好设备后兑现 ready；没有 WebGPU 或 wasm 未构建时兑现 unavailable。 */
  readonly status: Promise<TerminalRendererStatus>;
  /**
   * 到目前为止发出的外观、画布与差分帧全都画上（GPU 做完）时兑现这一帧的耗时报告；渲染器报错时拒绝。
   * 要 `report: true`（测试、性能门禁、开发面板用）。
   */
  whenRendered(): Promise<RenderedEvent>;
  dispose(): void;
}

function defaultWorker(): Worker {
  return new Worker(new URL("./worker.js", import.meta.url), {
    type: "module",
    name: "sigo-terminal-renderer",
  });
}

interface GpuNavigator {
  readonly gpu?: { requestAdapter(): Promise<unknown> };
}

let support: Promise<boolean> | undefined;

/**
 * 本环境能不能用新渲染器：有 OffscreenCanvas 转移、WebGPU 适配器。在挂视图之前先问，
 * 拿不到就用现有渲染器（画布一旦转给 Worker 就收不回来）。结果缓存。
 */
export function terminalRendererSupported(): Promise<boolean> {
  support ??= (async () => {
    if (typeof HTMLCanvasElement === "undefined") return false;
    if (!("transferControlToOffscreen" in HTMLCanvasElement.prototype)) return false;
    const gpu = (navigator as GpuNavigator).gpu;
    if (!gpu) return false;
    try {
      return (await gpu.requestAdapter()) !== null;
    } catch {
      return false;
    }
  })();
  return support;
}

/** status 兑现之前的占位（Promise 构造函数会同步换成真正的 resolve）。 */
function ignoreStatus(_status: TerminalRendererStatus) {}

export function createTerminalRenderer(options: TerminalRendererOptions = {}): TerminalRenderer {
  let worker: Worker | undefined;
  let container: HTMLElement | undefined;
  let canvas: HTMLCanvasElement | undefined;
  let lastLook: TerminalRendererLook | undefined;
  let disposed = false;
  /** 发给 Worker 的消息数，与 rendered 事件的 seq 对照。 */
  let sent = 0;
  let lastRendered: RenderedEvent | undefined;
  let failure: Error | undefined;
  const waiters: {
    target: number;
    resolve(event: RenderedEvent): void;
    reject(error: Error): void;
  }[] = [];
  let fontFamily: string | undefined;
  let fonts: RendererLook["fonts"] = [];
  let stopWatchingDpr: (() => void) | undefined;
  const queued: { request: RendererRequest; transfer: Transferable[] }[] = [];
  let settle: (status: TerminalRendererStatus) => void = ignoreStatus;
  const status = new Promise<TerminalRendererStatus>((resolve) => {
    settle = resolve;
  });

  const post = (target: Worker, request: RendererRequest, transfer: Transferable[] = []) => {
    sent += 1;
    target.postMessage(request, transfer);
  };

  const send = (request: RendererRequest, transfer: Transferable[] = []) => {
    if (disposed) return;
    if (worker) post(worker, request, transfer);
    else queued.push({ request, transfer });
  };

  const settleWaiters = () => {
    for (let index = waiters.length - 1; index >= 0; index -= 1) {
      const waiter = waiters[index];
      if (!waiter) continue;
      if (failure) waiter.reject(failure);
      else if (lastRendered && lastRendered.seq >= waiter.target) waiter.resolve(lastRendered);
      else continue;
      waiters.splice(index, 1);
    }
  };

  const onMessage = (event: MessageEvent<unknown>) => {
    const parsed = rendererEventSchema.safeParse(event.data);
    if (!parsed.success) return;
    const message = parsed.data;
    if (message.kind === "ready") settle({ kind: "ready" });
    if (message.kind === "unavailable") {
      settle({ kind: "unavailable", reason: message.reason });
      failure = new Error(`渲染器不可用：${message.reason}`);
    }
    if (message.kind === "error") failure = new Error(message.message);
    if (message.kind === "rendered") lastRendered = message;
    settleWaiters();
    options.onEvent?.(message);
  };

  const startWorker = (offscreen: OffscreenCanvas) => {
    worker = (options.createWorker ?? defaultWorker)();
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", (event) => {
      settle({ kind: "unavailable", reason: event.message || "渲染 Worker 加载失败" });
    });
    post(worker, { kind: "init", canvas: offscreen, report: options.report ?? false }, [offscreen]);
    for (const { request, transfer } of queued.splice(0)) post(worker, request, transfer);
  };

  /** 按外观定画布：CSS 尺寸每次都跟上，像素尺寸变了换一块新画布交给 Worker。 */
  const placeCanvas = (look: TerminalRendererLook) => {
    if (!container) return;
    const width = Math.max(1, Math.round(look.cols * look.cellWidth * look.dpr));
    const height = Math.max(1, Math.round(look.rows * look.cellHeight * look.dpr));
    if (!canvas || canvas.width !== width || canvas.height !== height) {
      const next = document.createElement("canvas");
      next.width = width;
      next.height = height;
      next.style.display = "block";
      container.replaceChildren(next);
      canvas = next;
      const offscreen = next.transferControlToOffscreen();
      if (worker) send({ kind: "canvas", canvas: offscreen }, [offscreen]);
      else startWorker(offscreen);
    }
    canvas.style.width = `${look.cols * look.cellWidth}px`;
    canvas.style.height = `${look.rows * look.cellHeight}px`;
  };

  /** 读本机字体交给 Worker（异步；读完时字体设置已经又变了就丢掉这次结果）。 */
  const loadLocalFonts = async (family: string) => {
    const local = await readLocalFonts(family);
    if (disposed || family !== fontFamily || !local.length) return;
    send(
      { kind: "localFonts", fonts: local },
      local.map((font) => font.data),
    );
  };

  const configure = (look: TerminalRendererLook) => {
    lastLook = look;
    if (look.fontFamily !== fontFamily) {
      fontFamily = look.fontFamily;
      fonts = pageFontFaces(look.fontFamily);
      void loadLocalFonts(look.fontFamily);
    }
    placeCanvas(look);
    const { cols: _cols, rows: _rows, ...rest } = look;
    send({ kind: "look", look: { ...rest, fonts } });
  };

  return {
    status,
    attach(target) {
      if (container || disposed) throw new Error("渲染器已接过容器");
      container = target;
      // DPR 变了（跨屏、缩放）：按新 DPR 重定画布像素尺寸并重新光栅，不等视图下一次推外观。
      stopWatchingDpr = watchDevicePixelRatio((dpr) => {
        if (lastLook && lastLook.dpr !== dpr) configure({ ...lastLook, dpr });
      });
      if (lastLook) configure(lastLook);
    },
    configure,
    whenRendered() {
      return new Promise<RenderedEvent>((resolve, reject) => {
        if (!options.report) {
          reject(new Error("whenRendered 需要 report: true"));
          return;
        }
        waiters.push({ target: sent, resolve, reject });
        settleWaiters();
      });
    },
    pushFrame(frame) {
      send({ kind: "frame", frame }, [frame]);
    },
    overlay(state) {
      send({ kind: "overlay", overlay: state });
    },
    dispose() {
      if (disposed) return;
      if (worker) post(worker, { kind: "dispose" });
      disposed = true;
      stopWatchingDpr?.();
      failure = new Error("渲染器已释放");
      settleWaiters();
      worker?.removeEventListener("message", onMessage);
      worker = undefined;
      queued.length = 0;
      canvas?.remove();
      settle({ kind: "unavailable", reason: "渲染器已释放" });
    },
  };
}
