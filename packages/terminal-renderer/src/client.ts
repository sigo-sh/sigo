// 主线程一侧（React-free）：渲染宿主管一个渲染模块（渲染 Worker，或主线程里同一套模块，SIGO-286）与它的通道；
// 主区全部窗格画在宿主开出的单画布上（surface.ts），每个窗格的渲染器满足 @sigo/terminal-view 的
// `ExternalTerminalRenderer`（attach / configure / overlay / release），由使用方交给终端视图。窗格内容直接读解析
// worker 的屏幕 SAB（ADR-0028）。
//
// 本文件管渲染宿主；单画布与窗格见 surface.ts，DPR 跟踪见 dpr.ts，按元素读屏幕文字见 attached.ts，
// 公开类型见 client-types.ts。
import type { PaneSink } from "./attached.ts";
import type {
  RendererCore,
  TerminalRendererHost,
  TerminalRendererHostOptions,
} from "./client-types.ts";
import { rendererEventSchema } from "./contract.ts";
import type { RendererBackend, RendererRequest } from "./contract.ts";
import type { RendererEvent } from "./contract.ts";
import { readLocalFonts } from "./local-fonts.ts";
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
export { readTerminalRendererText } from "./attached.ts";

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
    if (!parsed.success) return;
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
    if (message.pane !== undefined) sinks.get(message.pane)?.onEvent(message);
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
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const sink of sinks.values())
        sink.onEvent({ kind: "unavailable", reason: "渲染器已释放" });
      sinks.clear();
      worker?.terminate();
      worker = undefined;
      settleBackend(undefined);
    },
  };
  return host;
}

/** backend 兑现之前的占位（Promise 构造函数会同步换成真正的 resolve）。 */
function ignoreBackend(_backend: RendererBackend | undefined) {}
