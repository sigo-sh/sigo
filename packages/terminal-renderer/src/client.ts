// 主线程一侧（React-free）：在视图给的容器里建画布并交给渲染 Worker，转交外观与 Host 的差分帧。主线程不参与绘制。
// 一个页面一个渲染宿主（一个 Worker、一个 GPU 设备），每个窗格从它开一个渲染器（SIGO-187）。渲染器的形状满足
// @sigo/terminal-view 的 `ExternalTerminalRenderer`（attach / configure / overlay / release），由使用方交给终端视图。
//
// WebGPU 下画布像素尺寸由主线程在转交前定好，Worker 从不改它：WebKit 里 Worker 改 OffscreenCanvas 尺寸后 WebGPU
// 画面不再上屏（实测 Playwright WebKit 27.2，改尺寸前后重新 configure 都不行）。尺寸变了就换一块新画布。
// 回退到 WebGL2 时 GL 上下文跟画布绑定，换尺寸改由 Worker 设定画布宽高。
//
// 本文件管渲染宿主（宿主与 Worker 之间的通道）；单个窗格的渲染器见 pane.ts，环境探测见 support.ts，
// DPR 跟踪见 dpr.ts，公开类型见 client-types.ts。
import type {
  RendererCore,
  TerminalRenderer,
  TerminalRendererHost,
  TerminalRendererHostOptions,
  TerminalRendererOptions,
} from "./client-types.ts";
import { rendererEventSchema } from "./contract.ts";
import type { RendererBackend, RendererRequest } from "./contract.ts";
import type { RendererEvent } from "./contract.ts";
import { readLocalFonts } from "./local-fonts.ts";
import { openPane } from "./pane.ts";
import type { PaneSink } from "./pane.ts";
import { openSurface } from "./surface.ts";

export type {
  RendererBackend,
  RendererBackendPreference,
  RendererEvent,
  RendererLook,
  RendererOverlay,
} from "./contract.ts";
export type {
  SurfaceLayout,
  SurfacePane,
  SurfaceRect,
  TerminalRendererSurface,
} from "./surface.ts";
export type {
  RendererCore,
  RendererThread,
  RenderedEvent,
  TerminalRenderer,
  TerminalRendererEvent,
  TerminalRendererHost,
  TerminalRendererHostOptions,
  TerminalRendererLook,
  TerminalRendererOptions,
  TerminalRendererStatus,
} from "./client-types.ts";
export { watchDevicePixelRatio } from "./dpr.ts";
export { readTerminalRendererText } from "./pane.ts";
export { terminalRendererSupported } from "./support.ts";

function defaultCore(): Promise<RendererCore> {
  return import("./worker-core.ts");
}

/** 渲染模块的通道：渲染 Worker，或主线程里同一套模块（SIGO-286）。 */
interface CorePort {
  postMessage(message: RendererRequest, transfer: Transferable[]): void;
  terminate(): void;
}

function defaultWorker(): Worker {
  return new Worker(new URL("./worker.js", import.meta.url), {
    type: "module",
    name: "sigo-terminal-renderer",
  });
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
  let worker: CorePort | undefined;
  const thread = options.thread ?? "worker";
  let nextPane = 1;
  let nextSurface = 1;
  const presentedListeners = new Map<
    number,
    (event: Extract<RendererEvent, { kind: "presented" }>) => void
  >();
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
    if (!parsed.success) {
      const data = event.data;
      if (typeof data === "object" && data && "kind" in data && data.kind === "captured") {
        if (
          "bitmap" in data &&
          typeof ImageBitmap !== "undefined" &&
          data.bitmap instanceof ImageBitmap
        )
          data.bitmap.close();
        if ("pane" in data && typeof data.pane === "number")
          sinks
            .get(data.pane)
            ?.onEvent({ kind: "error", pane: data.pane, message: "网格交接位图回执无效" });
      }
      return;
    }
    const message = parsed.data;
    if (message.kind === "presented") {
      presentedListeners.get(message.surface)?.(message);
      return;
    }
    if (message.kind === "backend") {
      settleBackend(message.backend);
      return;
    }
    if (message.kind !== "ready" && message.kind !== "rendered" && message.pane === undefined) {
      if (message.kind === "unavailable") settleBackend(undefined);
      for (const sink of sinks.values()) sink.onEvent(message);
      return;
    }
    if (message.pane !== undefined) {
      const sink = sinks.get(message.pane);
      if (sink) sink.onEvent(message);
      else if (message.kind === "captured") message.bitmap.close();
    }
  };

  const failAll = (reason: string) => {
    settleBackend(undefined);
    for (const sink of sinks.values()) sink.onEvent({ kind: "unavailable", reason });
  };

  /** 主线程提交：同一套渲染模块在页面里跑，消息直接调，事件放到微任务里回（不在调用栈里重入）。 */
  const mainPort = (): CorePort => {
    let core: RendererCore | undefined;
    let stopped = false;
    const queued: RendererRequest[] = [];
    void (options.loadCore ?? defaultCore)().then(
      (loaded) => {
        if (stopped) return;
        loaded.setOutlet((data) =>
          queueMicrotask(() => onMessage({ data } as MessageEvent<unknown>)),
        );
        core = loaded;
        for (const request of queued.splice(0)) loaded.receive(request);
      },
      (error: unknown) => failAll(error instanceof Error ? error.message : "渲染模块加载失败"),
    );
    return {
      postMessage(message) {
        if (stopped) return;
        if (core) core.receive(message);
        else queued.push(message);
      },
      terminate() {
        stopped = true;
      },
    };
  };

  const workerPort = (): CorePort => {
    const created = (options.createWorker ?? defaultWorker)();
    created.addEventListener("message", onMessage);
    created.addEventListener("error", (event) => {
      failAll(event.message || "渲染 Worker 加载失败");
    });
    return {
      postMessage: (message, transfer) => created.postMessage(message, transfer),
      terminate() {
        created.removeEventListener("message", onMessage);
        created.terminate();
      },
    };
  };

  const ensureWorker = (): CorePort => {
    if (worker) return worker;
    const created = thread === "main" ? mainPort() : workerPort();
    const init: RendererRequest = { kind: "init", backend: options.backend ?? "auto" };
    created.postMessage(init, []);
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
    thread,
    get panes() {
      return sinks.size;
    },
    createSurface() {
      if (disposed) throw new Error("渲染宿主已释放");
      const surface = nextSurface;
      nextSurface += 1;
      ensureWorker();
      return openSurface({
        surface,
        thread,
        backend,
        post,
        nextPane() {
          const pane = nextPane;
          nextPane += 1;
          return pane;
        },
        loadLocalFonts,
        register: (pane, sink) => sinks.set(pane, sink),
        unregister: (pane) => sinks.delete(pane),
        onPresented: (listener) => presentedListeners.set(surface, listener),
      });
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

/** 在宿主上开一个窗格的渲染器；不给宿主时用页面共用的那个（一个 Worker、一个 GPU 设备画全部窗格）。 */
export function createTerminalRenderer(options: TerminalRendererOptions = {}): TerminalRenderer {
  const { host, ...rest } = options;
  return (host ?? defaultHost()).createRenderer(rest);
}
