// Public types for the renderer client: pane renderer, renderer host, and their options and events. Re-exported verbatim by client.ts.
// All panes render onto a single canvas (SIGO-286); see surface.ts.
import type {
  RendererBackend,
  RendererBackendPreference,
  RendererEvent,
  RendererLook,
  RendererOverlay,
} from "./contract.ts";
import type { TerminalRendererSurface } from "./surface.ts";

/** Timing report for a single rendered frame. */
export type RenderedEvent = Omit<Extract<RendererEvent, { kind: "rendered" }>, "pane">;

/** Events delivered to pane consumers (pane index stripped; module-level backend events are excluded). */
export type TerminalRendererEvent =
  | { readonly kind: "ready" }
  | { readonly kind: "unavailable"; readonly reason: string }
  | { readonly kind: "error"; readonly message: string }
  | RenderedEvent;

/** Appearance supplied by the view: the look needed by the renderer module plus grid columns/rows (to size the canvas). */
export type TerminalRendererLook = RendererLook & {
  readonly cols: number;
  readonly rows: number;
};

export type TerminalRendererStatus =
  | { readonly kind: "ready" }
  | { readonly kind: "unavailable"; readonly reason: string };

export interface TerminalRendererOptions {
  /** Emit a timing report (`rendered` event) for every drawn frame; for performance gates and tests, off by default. */
  readonly report?: boolean;
  /** Receives every validated event for this pane. */
  readonly onEvent?: (event: TerminalRendererEvent) => void;
}

export interface TerminalRendererHostOptions {
  /** Select backend: auto (default) tries WebGPU first and falls back to WebGL2 if no adapter is available; webgl2 forces fallback (testing/troubleshooting). */
  readonly backend?: RendererBackendPreference;
  /** Loads the renderer module; defaults to the bundled worker-core.js. Passed explicitly when tests run from source. */
  readonly loadCore?: () => Promise<RendererCore>;
}

/**
 * Entrypoint of the renderer module (worker-core): runs on the main thread and is called directly by client (ADR-0028: main-thread submission so the single canvas presents in the same frame as DOM;
 * parsing remains in the parser worker).
 */
export interface RendererCore {
  receive(data: unknown): void;
  setOutlet(outlet: (event: unknown) => void): void;
}

export interface TerminalRenderer {
  /** Places a transparent placeholder canvas (matching cell dimensions) in the container; content renders on the single canvas. May be called only once. */
  attach(container: HTMLElement): void;
  configure(look: TerminalRendererLook): void;
  /** Interaction overlay (SIGO-185): applied before the next draw (structured-cloned so the caller may retain ownership). */
  overlay(state: RendererOverlay): void;
  /**
   * Reads the parser worker's screen SAB directly (SIGO-285, ADR-0028): the renderer draws automatically when the frame counter changes; call again if the screen swaps to a new SAB,
   * or pass null to detach.
   */
  attachScreen(buffer: SharedArrayBuffer | null): void;
  /** Resolves to ready once the renderer module creates this pane on the single canvas; resolves to unavailable if neither WebGPU nor WebGL2 is available or wasm is not built. */
  readonly status: Promise<TerminalRendererStatus>;
  /**
   * Resolves with the frame timing report once all appearance, overlay, and published screen SAB contents so far are drawn (GPU work complete);
   * rejects on renderer error. Requires `report: true` (for tests and performance gates). The pane only renders while in the single canvas layout.
   */
  whenRendered(signal?: AbortSignal): Promise<RenderedEvent>;
  /** Most recently submitted draw appearance, including the canvas's effective DPR and grid. */
  readonly appearance?: TerminalRendererLook | undefined;
  /** Reads screen text drawn on this pane (trailing spaces per line and trailing blank lines stripped; waits if a draw is pending). For acceptance tests and dev instrumentation. */
  readText(): Promise<string>;
  dispose(): void;
}

/** One renderer host: one renderer module (main thread) and one GPU device, driving all single-canvas surfaces created on it. */
export interface TerminalRendererHost {
  /** Backend chosen by the renderer module (selected when the first single canvas opens; resolves to undefined if none is available). */
  readonly backend: Promise<RendererBackend | undefined>;
  /** Number of open panes. */
  readonly panes: number;
  /** Opens a single canvas (SIGO-286): all panes in the main area render onto it. */
  createSurface(): TerminalRendererSurface;
  /** Closes all panes and stops messaging the renderer module. */
  dispose(): void;
}
