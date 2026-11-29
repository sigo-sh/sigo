// 主线程一侧（React-free）：在视图给的容器里建画布并交给渲染 Worker，转交外观与 Host 的差分帧。主线程不参与绘制。
// 一个页面一个渲染宿主（一个 Worker、一个 GPU 设备），每个窗格从它开一个渲染器（SIGO-187）。渲染器的形状满足
// @sigo/terminal-view 的 `ExternalTerminalRenderer`（attach / configure / overlay / release），由使用方交给终端视图。
//
// WebGPU 下画布像素尺寸由主线程在转交前定好，Worker 从不改它：WebKit 里 Worker 改 OffscreenCanvas 尺寸后 WebGPU
// 画面不再上屏（实测 Playwright WebKit 27.2，改尺寸前后重新 configure 都不行）。尺寸变了就换一块新画布。
// 回退到 WebGL2 时 GL 上下文跟画布绑定，换尺寸改由 Worker 设定画布宽高。
import { rendererEventSchema } from "./contract.ts";
import type {
  RendererBackend,
  RendererBackendPreference,
  RendererEvent,
  RendererLook,
  RendererOverlay,
  RendererRequest,
} from "./contract.ts";
import { pageFontFaces } from "./fonts.ts";
import { readLocalFonts } from "./local-fonts.ts";

export type {
  RendererBackend,
  RendererBackendPreference,
  RendererEvent,
  RendererLook,
  RendererOverlay,
} from "./contract.ts";

/** 一帧的耗时报告。 */
export type RenderedEvent = Omit<Extract<RendererEvent, { kind: "rendered" }>, "pane">;

/** 交给窗格使用方的事件（窗格号已去掉；Worker 级的 backend 不在其中）。 */
export type TerminalRendererEvent =
  | { readonly kind: "ready" }
  | { readonly kind: "unavailable"; readonly reason: string }
  | { readonly kind: "error"; readonly message: string }
  | RenderedEvent;

/** 视图交来的外观：Worker 要的外观（字体文件除外，client 自己从页面样式表收集）加网格行列（定画布尺寸）。 */
export type TerminalRendererLook = Omit<RendererLook, "fonts"> & {
  readonly cols: number;
  readonly rows: number;
};

export type TerminalRendererStatus =
  | { readonly kind: "ready" }
  | { readonly kind: "unavailable"; readonly reason: string };

export interface TerminalRendererOptions {
  /** 每画一帧报一次耗时（`rendered` 事件）；性能门禁与测试用，默认关。 */
  readonly report?: boolean;
  /** 这个窗格的每个事件（已校验）。 */
  readonly onEvent?: (event: TerminalRendererEvent) => void;
  /** 开在哪个渲染宿主上；默认页面共用的那个。 */
  readonly host?: TerminalRendererHost;
}

export interface TerminalRendererHostOptions {
  /** 建 Worker；默认用包内的 worker.js。测试从源码跑时传入指向 worker.ts 的工厂。 */
  readonly createWorker?: () => Worker;
  /** 选后端：auto（默认）先试 WebGPU，拿不到适配器回退 WebGL2；webgl2 强制回退（测试、排障）。 */
  readonly backend?: RendererBackendPreference;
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
  /** 隐藏且不保留画布：释放画布像素；下一次 configure 再建回来（网格留在 Worker 里，整屏重画）。 */
  release(): void;
  /** 转交一份差分帧（ArrayBuffer 被转移，调用方之后不能再用它）。 */
  pushFrame(frame: ArrayBuffer): void;
  /** Worker 建好这个窗格后兑现 ready；没有 WebGPU 也没有 WebGL2、或 wasm 未构建时兑现 unavailable。 */
  readonly status: Promise<TerminalRendererStatus>;
  /**
   * 到目前为止发出的外观、画布与差分帧全都画上（GPU 做完）时兑现这一帧的耗时报告；渲染器报错时拒绝。
   * 要 `report: true`（测试、性能门禁用）。
   */
  whenRendered(): Promise<RenderedEvent>;
  /** 读这个窗格画上的屏幕文字（每行去尾空白、去末尾空行；有待画内容时等画完）。验收与开发埋点用。 */
  readText(): Promise<string>;
  dispose(): void;
}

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

/** 一个渲染宿主：一个 Worker、一个 GPU 设备，画开在它上面的全部窗格。 */
export interface TerminalRendererHost {
  /** 在这个宿主上开一个窗格的渲染器。 */
  createRenderer(options?: Omit<TerminalRendererOptions, "host">): TerminalRenderer;
  /** Worker 选定的后端（第一个窗格开出来时选；都不可用时兑现 undefined）。 */
  readonly backend: Promise<RendererBackend | undefined>;
  /** 开着的窗格数。 */
  readonly panes: number;
  /** 关掉全部窗格并结束 Worker。 */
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

async function webgpuAdapter(): Promise<boolean> {
  const gpu = (navigator as GpuNavigator).gpu;
  if (!gpu) return false;
  try {
    return (await gpu.requestAdapter()) !== null;
  } catch {
    // 探测失败按没有适配器处理。
    return false;
  }
}

function webgl2Context(): boolean {
  if (typeof OffscreenCanvas === "undefined") return false;
  try {
    return new OffscreenCanvas(1, 1).getContext("webgl2") !== null;
  } catch {
    // 取上下文抛错按不可用处理。
    return false;
  }
}

/**
 * 本环境能不能用新渲染器：有 OffscreenCanvas 转移，且有 WebGPU 适配器或 WebGL2（回退）。在挂视图之前先问，
 * 拿不到时工作台报「终端渲染器不可用」（画布一旦转给 Worker 就收不回来）。结果缓存。
 */
export function terminalRendererSupported(): Promise<boolean> {
  support ??= (async () => {
    if (typeof HTMLCanvasElement === "undefined") return false;
    if (!("transferControlToOffscreen" in HTMLCanvasElement.prototype)) return false;
    return (await webgpuAdapter()) || webgl2Context();
  })();
  return support;
}

/** 窗格在宿主里登记的回调。 */
interface PaneSink {
  onEvent(event: RendererEvent): void;
}

let pageHost: TerminalRendererHost | undefined;

/** 页面共用的渲染宿主（第一次用时建，之后一直留着：设备与管线建一次，冷切换不再付这笔）。 */
function defaultHost(): TerminalRendererHost {
  pageHost ??= createTerminalRendererHost();
  return pageHost;
}

export function createTerminalRendererHost(
  options: TerminalRendererHostOptions = {},
): TerminalRendererHost {
  let worker: Worker | undefined;
  let nextPane = 1;
  let disposed = false;
  const sinks = new Map<number, PaneSink>();
  let settleBackend: (backend: RendererBackend | undefined) => void = ignoreBackend;
  const backend = new Promise<RendererBackend | undefined>((resolve) => {
    settleBackend = resolve;
  });
  /** 已经读过（或正在读）的本机字体族：同族只读一次，Worker 里各窗格共用。 */
  const localFontFamilies = new Set<string>();

  const onMessage = (event: MessageEvent<unknown>) => {
    const parsed = rendererEventSchema.safeParse(event.data);
    if (!parsed.success) return;
    const message = parsed.data;
    if (message.kind === "backend") {
      settleBackend(message.backend);
      return;
    }
    if (message.kind !== "ready" && message.kind !== "rendered" && message.pane === undefined) {
      if (message.kind === "unavailable") settleBackend(undefined);
      for (const sink of sinks.values()) sink.onEvent(message);
      return;
    }
    if (message.pane !== undefined) sinks.get(message.pane)?.onEvent(message);
  };

  const ensureWorker = (): Worker => {
    if (worker) return worker;
    const created = (options.createWorker ?? defaultWorker)();
    created.addEventListener("message", onMessage);
    created.addEventListener("error", (event) => {
      const reason = event.message || "渲染 Worker 加载失败";
      settleBackend(undefined);
      for (const sink of sinks.values()) sink.onEvent({ kind: "unavailable", reason });
    });
    const init: RendererRequest = { kind: "init", backend: options.backend ?? "auto" };
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker.postMessage 没有 targetOrigin
    created.postMessage(init);
    worker = created;
    return created;
  };

  const post = (request: RendererRequest, transfer: Transferable[] = []) => {
    if (disposed) return;
    ensureWorker().postMessage(request, transfer);
  };

  /** 读本机字体交给 Worker（异步，同族只读一次）。 */
  const loadLocalFonts = async (family: string) => {
    if (localFontFamilies.has(family)) return;
    localFontFamilies.add(family);
    const fonts = await readLocalFonts(family);
    if (disposed || !fonts.length) return;
    post(
      { kind: "localFonts", family, fonts },
      fonts.map((font) => font.data),
    );
  };

  const host: TerminalRendererHost = {
    backend,
    get panes() {
      return sinks.size;
    },
    createRenderer(rendererOptions = {}) {
      if (disposed) throw new Error("渲染宿主已释放");
      const pane = nextPane;
      nextPane += 1;
      // Worker 一建就选后端（建设备）；窗格等后端定了再建画布。
      ensureWorker();
      return openPane({
        pane,
        options: rendererOptions,
        backend,
        post,
        loadLocalFonts,
        register: (sink) => sinks.set(pane, sink),
        unregister: () => sinks.delete(pane),
      });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const sink of sinks.values())
        sink.onEvent({ kind: "unavailable", reason: "渲染器已释放" });
      sinks.clear();
      worker?.removeEventListener("message", onMessage);
      worker?.terminate();
      worker = undefined;
      settleBackend(undefined);
      if (pageHost === host) pageHost = undefined;
    },
  };
  return host;
}

/** backend 兑现之前的占位（Promise 构造函数会同步换成真正的 resolve）。 */
function ignoreBackend(_backend: RendererBackend | undefined) {}

/** status 兑现之前的占位。 */
function ignoreStatus(_status: TerminalRendererStatus) {}

interface PaneWiring {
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
    case "backend":
    case "text":
      return undefined;
  }
}

/** 在宿主上开一个窗格：画布、外观、差分帧都带窗格号发给共用的 Worker。 */
function openPane(wiring: PaneWiring): TerminalRenderer {
  const { pane, options } = wiring;
  let container: HTMLElement | undefined;
  let canvas: HTMLCanvasElement | undefined;
  /** 画布当前的像素尺寸（WebGL2 下由 Worker 改宽高，主线程的画布元素读不到）。 */
  let pixels: { width: number; height: number } | undefined;
  let opened = false;
  let lastLook: TerminalRendererLook | undefined;
  let disposed = false;
  /** 宿主选定的后端；兑现之前不建画布（WebGPU 换画布、WebGL2 改尺寸，两种做法要先知道是哪种）。 */
  let backend: RendererBackend | undefined;
  let backendKnown = false;
  /** 发给 Worker 的这个窗格的消息数，与 rendered 事件的 seq 对照。 */
  let sent = 0;
  let lastRendered: RenderedEvent | undefined;
  let failure: Error | undefined;
  const waiters: {
    target: number;
    resolve(event: RenderedEvent): void;
    reject(error: Error): void;
  }[] = [];
  let nextRead = 0;
  const reads = new Map<number, (text: string) => void>();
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
    sent += 1;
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
      else if (lastRendered && lastRendered.seq >= waiter.target) waiter.resolve(lastRendered);
      else continue;
      waiters.splice(index, 1);
    }
  };

  wiring.register({
    onEvent(message) {
      if (message.kind === "text") {
        reads.get(message.id)?.(message.text);
        reads.delete(message.id);
        return;
      }
      const event = toPaneEvent(message);
      if (!event) return;
      if (event.kind === "ready") settle({ kind: "ready" });
      if (event.kind === "unavailable") {
        settle({ kind: "unavailable", reason: event.reason });
        failure = new Error(`渲染器不可用：${event.reason}`);
        for (const resolve of reads.values()) resolve("");
        reads.clear();
      }
      if (event.kind === "error") failure = new Error(event.message);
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
    container?.replaceChildren(next);
    canvas = next;
    pixels = { width, height };
    return next.transferControlToOffscreen();
  };

  /** 按外观定画布：CSS 尺寸每次都跟上；像素尺寸变了 WebGPU 换一块新画布，WebGL2 让 Worker 改尺寸。 */
  const placeCanvas = (look: TerminalRendererLook) => {
    if (!container || !backendKnown || disposed) return;
    const width = Math.max(1, Math.round(look.cols * look.cellWidth * look.dpr));
    const height = Math.max(1, Math.round(look.rows * look.cellHeight * look.dpr));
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
    if (lastLook) placeCanvas(lastLook);
  });

  const configure = (look: TerminalRendererLook) => {
    lastLook = look;
    if (look.fontFamily !== fontFamily) {
      fontFamily = look.fontFamily;
      fonts = pageFontFaces(look.fontFamily);
      void wiring.loadLocalFonts(look.fontFamily);
    }
    placeCanvas(look);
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
      send({ kind: "frame", pane, frame }, [frame]);
    },
    readText() {
      if (disposed) return Promise.resolve("");
      const id = nextRead;
      nextRead += 1;
      return new Promise<string>((resolve) => {
        reads.set(id, resolve);
        send({ kind: "read", pane, id });
      });
    },
    overlay(state) {
      send({ kind: "overlay", pane, overlay: state });
    },
    release() {
      if (!canvas || disposed) return;
      send({ kind: "release", pane });
      canvas.remove();
      canvas = undefined;
      pixels = undefined;
    },
    dispose() {
      if (disposed) return;
      if (opened) post({ kind: "close", pane });
      disposed = true;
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

/** 在宿主上开一个窗格的渲染器；不给宿主时用页面共用的那个（一个 Worker、一个 GPU 设备画全部窗格）。 */
export function createTerminalRenderer(options: TerminalRendererOptions = {}): TerminalRenderer {
  const { host, ...rest } = options;
  return (host ?? defaultHost()).createRenderer(rest);
}
