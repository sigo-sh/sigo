// Main-thread side (React-free): the renderer host manages one renderer module and its messages; the module runs on the main thread (ADR-0028: main-thread submission so the single canvas
// presents in the same frame as DOM; parsing remains in the parser worker).
// All panes in the main area render onto the single canvas opened by the host (surface.ts); each pane's renderer satisfies @sigo/terminal-view's
// `ExternalTerminalRenderer` (attach / configure / overlay / release) and is passed to the terminal view by the caller. Pane content reads directly from the parser
// worker's screen SAB (ADR-0028).
//
// This file manages the renderer host; see surface.ts for the single canvas and panes, dpr.ts for DPR tracking, attached.ts for reading screen text by element,
// and client-types.ts for public types.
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

// The renderer module is a page singleton (main-thread submission, ADR-0028): renderer hosts share its pane and surface tables, so pane and surface IDs
// are allocated page-wide and events are routed to the host that registered each ID.
let nextHost = 1;
let nextPane = 1;
let nextSurface = 1;
/** Pane ID -> pane receiving its events. */
const paneSinks = new Map<number, PaneSink>();
/** Surface ID -> surface receiving its presented events. */
const presentedListeners = new Map<
  number,
  (event: Extract<RendererEvent, { kind: "presented" }>) => void
>();
/** Host ID -> entry point for backend settlement and whole-host unavailability events. */
const hostRoutes = new Map<number, HostRoute>();

interface HostRoute {
  settleBackend(backend: RendererBackend | undefined): void;
  /** Broadcasts an event to all panes of this host. */
  broadcast(event: RendererEvent): void;
}

/** Dispatches events from the renderer module (scheduled in a microtask to avoid re-entering the module's call stack). */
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
  /** Messages queued before the renderer module finishes loading. */
  const queued: RendererRequest[] = [];
  let disposed = false;
  /** Panes and surfaces opened by this host (closed together inside the renderer module when the host is disposed). */
  const sinks = new Map<number, PaneSink>();
  const surfaces = new Set<number>();
  let settleBackend: (backend: RendererBackend | undefined) => void = ignoreBackend;
  const backend = new Promise<RendererBackend | undefined>((resolve) => {
    settleBackend = resolve;
  });
  /** Local font families already read (or currently reading): read once per family and shared across all panes in the module. */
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

  /** Reads local fonts and forwards them to the renderer module (async, once per family). */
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
      // The renderer module is shared page-wide: close any panes and surfaces still open on this host so none leak to other hosts.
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

/** Placeholder before backend settles (the Promise constructor synchronously swaps this for the real resolve). */
function ignoreBackend(_backend: RendererBackend | undefined) {}
