// 主线程一侧（React-free）：渲染宿主管一个渲染模块与它的消息；渲染模块跑在主线程里（ADR-0028：主线程提交，单画布
// 与 DOM 同一帧上屏；解析仍在解析 worker）。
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

// 渲染模块是页面里的单例（主线程提交，ADR-0028）：各渲染宿主共用它的窗格表与画面表，所以窗格号、画面号在全页
// 分配，事件按号分给登记它的宿主。
let nextHost = 1;
let nextPane = 1;
let nextSurface = 1;
/** 窗格号 → 收它事件的窗格。 */
const paneSinks = new Map<number, PaneSink>();
/** 画面号 → 收它 presented 的画面。 */
const presentedListeners = new Map<
  number,
  (event: Extract<RendererEvent, { kind: "presented" }>) => void
>();
/** 宿主号 → 宿主收后端与「整个宿主不可用」的入口。 */
const hostRoutes = new Map<number, HostRoute>();

interface HostRoute {
  settleBackend(backend: RendererBackend | undefined): void;
  /** 发给这个宿主的全部窗格。 */
  broadcast(event: RendererEvent): void;
}

/** 渲染模块发来的事件（放在微任务里调，不在渲染模块的调用栈里重入）。 */
function dispatch(data: unknown) {
  const parsed = rendererEventSchema.safeParse(data);
  if (!parsed.success) return;
  const message = parsed.data;
  switch (message.kind) {
    case "presented":
      presentedListeners.get(message.surface)?.(message);
      return;
    case "backend":
      hostRoutes.get(message.host)?.settleBackend(message.backend);
      return;
    case "ready":
    case "rendered":
    case "text":
      paneSinks.get(message.pane)?.onEvent(message);
      return;
    case "unavailable":
    case "error":
      if (message.pane !== undefined) {
        paneSinks.get(message.pane)?.onEvent(message);
        return;
      }
      if (message.kind === "unavailable" && message.host !== undefined) {
        const route = hostRoutes.get(message.host);
        route?.settleBackend(undefined);
        route?.broadcast(message);
        return;
      }
      for (const route of hostRoutes.values()) route.broadcast(message);
      return;
  }
}

export function createTerminalRendererHost(
  options: TerminalRendererHostOptions = {},
): TerminalRendererHost {
  const id = nextHost;
  nextHost += 1;
  let core: RendererCore | undefined;
  /** 渲染模块加载完之前的消息。 */
  const queued: RendererRequest[] = [];
  let disposed = false;
  /** 这个宿主开的窗格与画面（释放宿主时在渲染模块里一并关掉）。 */
  const sinks = new Map<number, PaneSink>();
  const surfaces = new Set<number>();
  let settleBackend: (backend: RendererBackend | undefined) => void = ignoreBackend;
  const backend = new Promise<RendererBackend | undefined>((resolve) => {
    settleBackend = resolve;
  });
  /** 已经读过（或正在读）的本机字体族：同族只读一次，渲染模块里各窗格共用。 */
  const localFontFamilies = new Set<string>();

  const broadcast = (event: RendererEvent) => {
    for (const sink of sinks.values()) sink.onEvent(event);
  };
  hostRoutes.set(id, { settleBackend, broadcast });

  const post = (request: RendererRequest) => {
    if (disposed) return;
    if (core) core.receive(request);
    else queued.push(request);
  };

  post({ kind: "init", host: id, backend: options.backend ?? "auto" });
  void (options.loadCore ?? defaultCore)().then(
    (loaded) => {
      if (disposed) return;
      loaded.setOutlet((data) => queueMicrotask(() => dispatch(data)));
      core = loaded;
      for (const request of queued.splice(0)) loaded.receive(request);
    },
    (error: unknown) => {
      settleBackend(undefined);
      broadcast({
        kind: "unavailable",
        reason: error instanceof Error ? error.message : "渲染模块加载失败",
      });
    },
  );

  /** 读本机字体交给渲染模块（异步，同族只读一次）。 */
  const loadLocalFonts = async (family: string) => {
    if (localFontFamilies.has(family)) return;
    localFontFamilies.add(family);
    const fonts = await readLocalFonts(family);
    if (disposed || !fonts.length) return;
    post({ kind: "localFonts", family, fonts });
  };

  const host: TerminalRendererHost = {
    backend,
    get panes() {
      return sinks.size;
    },
    createSurface() {
      if (disposed) throw new Error("渲染宿主已释放");
      const surface = nextSurface;
      nextSurface += 1;
      surfaces.add(surface);
      return openSurface({
        surface,
        backend,
        post(request) {
          if (request.kind === "surfaceClose") {
            surfaces.delete(surface);
            presentedListeners.delete(surface);
          }
          post(request);
        },
        nextPane() {
          const pane = nextPane;
          nextPane += 1;
          return pane;
        },
        loadLocalFonts,
        register(pane, sink) {
          sinks.set(pane, sink);
          paneSinks.set(pane, sink);
        },
        unregister(pane) {
          sinks.delete(pane);
          paneSinks.delete(pane);
        },
        onPresented: (listener) => presentedListeners.set(surface, listener),
      });
    },
    dispose() {
      if (disposed) return;
      // 渲染模块全页共用：这个宿主还开着的窗格与画面在里面关掉，不留给别的宿主。
      for (const pane of sinks.keys()) post({ kind: "close", pane });
      for (const surface of surfaces) post({ kind: "surfaceClose", surface });
      disposed = true;
      broadcast({ kind: "unavailable", reason: "渲染器已释放" });
      for (const pane of sinks.keys()) paneSinks.delete(pane);
      for (const surface of surfaces) presentedListeners.delete(surface);
      sinks.clear();
      surfaces.clear();
      hostRoutes.delete(id);
      settleBackend(undefined);
    },
  };
  return host;
}

/** backend 兑现之前的占位（Promise 构造函数会同步换成真正的 resolve）。 */
function ignoreBackend(_backend: RendererBackend | undefined) {}
