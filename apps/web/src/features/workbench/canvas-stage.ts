// Single-canvas stage (ADR-0028, SIGO-286): one canvas and one layout engine for the workbench main area, React-free.
// - The layout engine (pane-layout.ts) computes pane geometry here for all mounted tabs in the window;
// - In the same relayout pass, it synchronously does three things: writes positions to DOM cards and dividers, hands the complete set of visible-tab pane
//   positions plus their title bar images to the single canvas (renderer draws immediately on receipt), and reports each pane's rows/cols to its connection
//   (foreground input-holding terminals resize their PTY immediately).
// - Pane title bars are drawn on the canvas too (SIGO-303, canvas-chrome.ts): the DOM card frame paints at least one frame after the canvas, so title bar ink
//   left in the DOM trailed the terminal content while dragging; DOM title bars keep layout, semantics, and interaction only.
// - Divider accent lines (hover, drag, keyboard focus) are drawn on the canvas for the same reason (SIGO-352): a DOM line trailed the panes by a frame
//   while dragging and covered terminal content on that frame. The DOM divider keeps hit target, cursor, semantics, and the line's styling.
// - Background-tab terminals do not resize on every relayout: once rows/cols stay unchanged for ~1 s, they are pre-sized to layout (pane-presize.ts, SIGO-299, ADR-0016
//   amended 2026-12-03), isomorphic to herdr-app's fit_hidden_tabs.
// - Relayout triggers: window resize events (at frame start, before layout), stage ResizeObserver (e.g. sidebar collapse), divider dragging (synchronously in pointermove),
//   and tab tree or visibility changes (synchronously in React post-commit layout effect).
// Outside the main area (standalone terminal page), panes still keep their own individual canvas.
import type { LayoutNode } from "@sigo/layout/contract";
import type {
  SurfaceChrome,
  SurfacePane,
  SurfaceRadius,
  TerminalRenderer,
  TerminalRendererSurface,
} from "@sigo/terminal-renderer/client";
import type { TerminalGrid } from "@sigo/terminals/contract";

import {
  CHROME_HEADER_SELECTOR,
  ChromeImage,
  snapshotChrome,
  snapshotDivider,
  type ChromeSnapshot,
} from "./canvas-chrome.ts";
import {
  PaneInsetsMemory,
  cardElementFor,
  clipRadiusFor,
  paneChrome,
  readCardRadius,
  samePaneInsets,
  type MeasuredInsets,
  type PaneInsets,
} from "./pane-insets.ts";
import {
  dividerMinimums,
  layoutTab,
  paneGridFor,
  storedWeights,
  type DividerGeometry,
  type Rect,
  type SplitDraft,
  type TabGeometry,
} from "./pane-layout.ts";
import { PresizePlanner, type PresizeRun } from "./pane-presize.ts";
import { MIN_PANE_PIXELS } from "./split-weights.ts";
import { minimumViewportSize } from "./terminal-viewport.ts";

/** Input provided to the stage for one tab. */
export interface StageTab {
  readonly root: LayoutNode;
  readonly expanded: string | undefined;
  /** Visible in the foreground (not in the preparation slot or kept in background): only its panes draw on the canvas. */
  readonly presented: boolean;
  /** Tab's tree element (`.workspace-tree`): used to read card gap. */
  readonly element: HTMLElement;
}

/** Interface provided by a pane connection to the stage. */
export interface StagePaneBinding {
  readonly renderer: TerminalRenderer;
  /** Outer viewport (`.terminal-viewport`): measures its insets inside the card and screen origin. */
  readonly viewport: HTMLElement;
  /** Cell metrics (0 before the view attaches). */
  cell(): { readonly width: number; readonly height: number };
  /** Grid dimensions computed by the layout engine for this pane (sent on every relayout; caller diffs as needed). */
  onGrid(grid: TerminalGrid): void;
  /**
   * Called synchronously in `present()` before canvas relayout when this pane's tab moves to foreground (true) or background (false) during an in-place scene switch.
   * Lets the pane take control via attention and lay out its viewport in the same task so the canvas draws the updated position in this frame (SIGO-290).
   */
  onPresented?(presented: boolean): void;
  /**
   * Pre-size this terminal's PTY to the layout once geometry stabilizes (SIGO-299): resizes background local terminals ahead of time so programs redraw offscreen.
   * Foreground terminals, those held by other devices, and remote computers are skipped by the connection itself.
   */
  presize?: PresizeRun;
  /**
   * If size still mismatches right before switching to this tab (reclaimed by another client, or just attached before pre-sizing): resize to layout and wait for redraw. Returns undefined if already matching.
   * Cancels preparation if `signal` aborts (user clicked elsewhere).
   */
  prepare?(signal: AbortSignal): Promise<void> | undefined;
}

/** Viewport position inside a card: distances from viewport content box to card edges, and screen origin relative to viewport content box (CSS pixels). */
interface StagePane extends StagePaneBinding {
  /** Pane id in the layout. */
  readonly pane: string;
  /** Owning tab. */
  readonly tab: TabKey;
  insets: MeasuredInsets | undefined;
  /** Card element whose computed corner radius was cached (avoids getComputedStyle on relayout hot paths). */
  cardElement?: HTMLElement;
  cardRadius?: SurfaceRadius;
  /** Most recently measured cell metrics (hidden views cannot measure cells and reuse this). */
  lastCell?: { width: number; height: number };
  readonly observer: ResizeObserver;
  /** Canvas host inline offset (follow-bottom, scrollback) changed: cell origin moves accordingly. */
  readonly shifts: MutationObserver;
}

interface TabState extends Omit<StageTab, "presented"> {
  presented: boolean;
  /** Visibility last reported by React (when different from `presented`, `present()` switched in place and React has not caught up yet). */
  reported: boolean;
  readonly drafts: Map<string, SplitDraft>;
  geometry: TabGeometry | undefined;
  gap: number;
}

/** Actual main-axis sizes and lower bounds on both sides of a divider (CSS pixels). */
export interface DividerMeasure {
  /** Both sides are arranged vertically (a column, or a stacked row on narrow screens). */
  readonly vertical: boolean;
  readonly before: number;
  readonly after: number;
  readonly minBefore: number;
  readonly minAfter: number;
}

/** Readings from one relayout pass (for per-frame sampling and dev instrumentation). */
export interface StageReport {
  readonly seq: number;
  readonly width: number;
  readonly height: number;
  readonly panes: number;
}

const NARROW = "(max-width: 680px)";

/**
 * Key for a tab on the stage: Space and Tab id pair. The same pair always yields the same interned object, so it works directly as a Map key and effect dependency.
 * The intern table grows only with tabs seen in the window.
 */
export interface TabKey {
  readonly space: string;
  readonly tab: string;
}

const tabKeys = new Map<string, Map<string, TabKey>>();

export function tabKey(space: string, tab: string): TabKey {
  let tabs = tabKeys.get(space);
  if (!tabs) {
    tabs = new Map();
    tabKeys.set(space, tabs);
  }
  let key = tabs.get(tab);
  if (!key) {
    key = Object.freeze({ space, tab });
    tabs.set(tab, key);
  }
  return key;
}

/** Two-level keyed table: tab -> id within tab -> value. */
class TabTable<K, V> {
  readonly #tabs = new Map<TabKey, Map<K, V>>();

  get(tab: TabKey, key: K): V | undefined {
    return this.#tabs.get(tab)?.get(key);
  }

  set(tab: TabKey, key: K, value: V): void {
    let entries = this.#tabs.get(tab);
    if (!entries) {
      entries = new Map();
      this.#tabs.set(tab, entries);
    }
    entries.set(key, value);
  }

  delete(tab: TabKey, key: K): void {
    const entries = this.#tabs.get(tab);
    if (!entries?.delete(key) || entries.size) return;
    this.#tabs.delete(tab);
  }

  *values(): IterableIterator<V> {
    for (const entries of this.#tabs.values()) yield* entries.values();
  }

  *entries(): IterableIterator<[TabKey, K, V]> {
    for (const [tab, entries] of this.#tabs)
      for (const [key, value] of entries) yield [tab, key, value];
  }

  clear(): void {
    this.#tabs.clear();
  }
}

/** Divider key within a tab: owning split and index. */
function dividerKey(splitId: string, index: number) {
  return `${index}:${splitId}`;
}

export class CanvasStage {
  readonly #element: HTMLElement;
  readonly #surface: TerminalRendererSurface;
  readonly #tabs = new Map<TabKey, TabState>();
  readonly #leaves = new TabTable<string, HTMLElement>();
  readonly #dividers = new TabTable<string, HTMLElement>();
  readonly #panes = new TabTable<string, StagePane>();
  readonly #observer: ResizeObserver;
  readonly #insets = new PaneInsetsMemory();
  /** Chrome images in the presented tab: pane title bars (SIGO-303) and divider accent lines (SIGO-352), keyed `pane:<id>` and `divider:<key>`. */
  readonly #chrome = new TabTable<string, ChromeImage>();
  /** Pending animation frame following a divider accent line fade. */
  #fadeFrame = 0;
  /** Per-leaf observers repainting title bar images when title bar content changes (title, status, captions). */
  readonly #watchers = new Map<HTMLElement, MutationObserver>();
  /** Theme switches restyle title bars without touching them. */
  readonly #theme: MutationObserver;
  /** Pane placements of the last relayout (reused when only title bars repaint). */
  #placements: SurfacePane[] = [];
  /** Waiting for (or past) the first frame with title bars: DOM title bar ink hides only once the canvas shows it. */
  #chromeShown = false;
  /** Most recently measured cell metrics (all panes share the same font size setting). */
  #typicalCell: { width: number; height: number } | undefined;
  #size = { width: 0, height: 0 };
  /** Whether the previous relayout was narrow (rows also stack vertically). */
  #stackRows = false;
  #seq = 0;
  #disposed = false;
  #gridDeferred = false;
  readonly #presize = new PresizePlanner<StagePane>({
    schedule(ms, run) {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
    rank: (pane) => this.#rank(pane),
  });
  /** Most recent relayout pass (read by per-frame sampling). */
  last: StageReport | undefined;

  constructor(element: HTMLElement, surface: TerminalRendererSurface) {
    this.#element = element;
    this.#surface = surface;
    surface.attach(element);
    this.#observer = new ResizeObserver(() => this.relayout());
    this.#observer.observe(element);
    window.addEventListener("resize", this.#onResize);
    this.#theme = new MutationObserver(() => this.#repaintChrome());
    this.#theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style"],
    });
    document.fonts?.addEventListener("loadingdone", this.#onFonts);
    element.addEventListener("transitionend", this.#onTransition);
    element.addEventListener("transitionrun", this.#onTransitionRun);
  }

  get surface(): TerminalRendererSurface {
    return this.#surface;
  }

  /** Window resized: relayout at the start of the frame using the new stage dimensions (one layout read), without waiting for ResizeObserver. */
  readonly #onResize = () => this.relayout(true);

  /** Web fonts finished loading: title bars painted with a fallback font repaint. */
  readonly #onFonts = () => this.#repaintChrome();

  /**
   * A title bar color or opacity finished transitioning: the mutation that started it was snapshotted at the transition's start value (under Reduce
   * Motion every property transitions for 0.01ms, theme switches included), so repaint with the settled value.
   */
  readonly #onTransition = (event: TransitionEvent) => {
    if (!PAINTED_TRANSITION.test(event.propertyName)) return;
    if (event.target instanceof Element && (isDivider(event.target) || nearHeader(event.target)))
      this.#repaintChrome();
  };

  /**
   * A divider accent line started fading (hover, focus, drag start or end): follow it frame by frame until it settles, so the canvas copy fades like
   * the DOM line it replaces. Geometry changes never animate; they repaint synchronously in relayout.
   */
  readonly #onTransitionRun = (event: TransitionEvent) => {
    if (!PAINTED_TRANSITION.test(event.propertyName)) return;
    if (event.target instanceof Element && isDivider(event.target) && !this.#fadeFrame)
      this.#fadeFrame = requestAnimationFrame(this.#followFade);
  };

  readonly #followFade = () => {
    this.#fadeFrame = 0;
    this.#repaintChrome();
    if (this.#disposed) return;
    const fading = [...this.#dividers.values()].some((divider) =>
      divider
        .getAnimations({ subtree: true })
        .some((animation) => animation.playState === "running"),
    );
    if (fading) this.#fadeFrame = requestAnimationFrame(this.#followFade);
  };

  setTab(key: TabKey, tab: StageTab): void {
    const previous = this.#tabs.get(key);
    // Adopt visibility only when React's own value changed: after `present()` switches scenes in place, React still reports the stale value before its deferred selection re-render,
    // so it must not pull the screen back to the old scene (SIGO-290).
    const reported = tab.presented;
    const presented = previous && previous.reported === reported ? previous.presented : reported;
    const drafts = previous?.drafts ?? new Map<string, SplitDraft>();
    const gap =
      previous && previous.element === tab.element && previous.root === tab.root
        ? previous.gap
        : readGap(tab.element);
    if (
      previous &&
      previous.root === tab.root &&
      previous.expanded === tab.expanded &&
      previous.presented === presented &&
      previous.element === tab.element &&
      previous.gap === gap
    ) {
      previous.reported = reported;
      return;
    }
    this.#tabs.set(key, { ...tab, presented, reported, drafts, gap, geometry: undefined });
    this.relayout();
  }

  /**
   * In-place workbench scene switch (SIGO-290): synchronously brings `key` to the foreground inside the click handler -- tab tree visibility and canvas layout update in the same task,
   * and when React subsequently re-renders for the updated selection it matches (`setTab` compares equal and skips relayout). Passing `undefined` hides all tabs (switching to an empty Space).
   */
  present(key: TabKey | undefined): void {
    const changed = new Map<TabKey, boolean>();
    for (const [tabKey, tab] of this.#tabs) {
      const shown = tabKey === key;
      if (tab.presented !== shown) changed.set(tabKey, shown);
      tab.presented = shown;
      const element = tab.element;
      element.hidden = !shown;
      element.inert = !shown;
      if (shown) element.removeAttribute("aria-hidden");
      else element.setAttribute("aria-hidden", "true");
    }
    // Panes moving to foreground synchronously take control and lay out their viewport first (not laid out while hidden), then the canvas relayouts with the updated positions; panes moving to background drop attention.
    for (const entry of this.#panes.values()) {
      const shown = changed.get(entry.tab);
      if (shown !== undefined) entry.onPresented?.(shown);
    }
    this.relayout();
  }

  /**
   * Before switching to `key` (SIGO-299 fallback): resize any terminals in the tab whose dimensions still mismatch and wait for redraws.
   * Returns undefined when all match (switches in the same frame); wait timeout is enforced by the caller.
   */
  prepare(key: TabKey, signal: AbortSignal): Promise<void> | undefined {
    const waits: Promise<void>[] = [];
    for (const entry of this.#panes.values()) {
      if (entry.tab !== key) continue;
      const wait = entry.prepare?.(signal);
      if (wait) waits.push(wait);
    }
    return waits.length ? Promise.all(waits).then(() => undefined) : undefined;
  }

  /** Pre-sizing priority: current tab, other tabs in the current Space, everything else. */
  #rank(pane: StagePane): number {
    const { tab } = pane;
    let presented: TabKey | undefined;
    for (const [key, state] of this.#tabs) if (state.presented) presented = key;
    if (!presented) return 2;
    if (tab === presented) return 0;
    return tab.space === presented.space ? 1 : 2;
  }

  removeTab(key: TabKey): void {
    if (this.#tabs.delete(key)) this.relayout();
  }

  /** Stage's workbench layer hidden (standalone terminal page, another core active) or shown: skip pre-sizing background terminals while hidden; relayout once when shown. */
  setActive(active: boolean): void {
    this.#presize.setActive(active);
    if (active) this.relayout();
  }

  /**
   * Defer reporting PTY grid changes while the shell sidebar animates (ADR-0010 Addendum): cards and canvas keep repositioning every frame,
   * while foreground terminals receive one final resize when the transition settles instead of a per-frame SIGWINCH burst.
   */
  setGridDeferred(deferred: boolean): void {
    if (this.#gridDeferred === deferred) return;
    this.#gridDeferred = deferred;
    if (!deferred) this.relayout(true);
  }

  /** Divider drag draft: synchronously relayout (cards, canvas, and grids update in the same pointermove). */
  setDraft(tab: TabKey, splitId: string, weights: readonly number[]): void {
    const state = this.#tabs.get(tab);
    const node = state && findNode(state.root, splitId);
    if (!state || !node) return;
    state.drafts.set(splitId, { base: storedWeights(node), weights });
    this.relayout();
  }

  /**
   * Sizes and lower bounds on both sides of a divider (shared by pointer drag and keyboard resize):
   * sizes come from engine geometry, and lower bounds are computed from the minimum cell grid each
   * pane viewport in either subtree can hold (pane card insets plus two whole cells), without DOM nesting.
   */
  measureDivider(tab: TabKey, splitId: string, index: number): DividerMeasure | undefined {
    const state = this.#tabs.get(tab);
    const geometry = state?.geometry;
    const divider = geometry?.dividers.find(
      (item) => item.splitId === splitId && item.index === index,
    );
    if (!state || !geometry || !divider) return undefined;
    const { vertical } = divider;
    const minimums = dividerMinimums(
      state.root,
      { splitId, index },
      geometry,
      { vertical, stackRows: this.#stackRows },
      (pane, size) => {
        const viewport = this.#leaves
          .get(tab, pane)
          ?.querySelector<HTMLElement>(".terminal-viewport");
        const box = viewport?.getBoundingClientRect();
        const inner = box && (vertical ? box.height : box.width);
        if (!viewport || !inner) return MIN_PANE_PIXELS;
        return Math.max(MIN_PANE_PIXELS, size - inner + minimumViewportSize(viewport, vertical));
      },
    );
    return minimums && { vertical, before: divider.before, after: divider.after, ...minimums };
  }

  registerLeaf(tab: TabKey, pane: string, element: HTMLElement | null): void {
    if (!element) {
      this.#leaves.delete(tab, pane);
      return;
    }
    this.#leaves.set(tab, pane, element);
    this.#watch(element);
    const rect = this.#tabs.get(tab)?.geometry?.panes.get(pane);
    if (rect) place(element, rect);
  }

  registerDivider(tab: TabKey, splitId: string, index: number, element: HTMLElement | null): void {
    const key = dividerKey(splitId, index);
    if (!element) {
      this.#dividers.delete(tab, key);
      return;
    }
    this.#dividers.set(tab, key, element);
    const divider = this.#tabs
      .get(tab)
      ?.geometry?.dividers.find((item) => item.splitId === splitId && item.index === index);
    if (divider) place(element, divider.rect);
  }

  /** Bind a pane connection to the surface: locate its layout position from the card containing the viewport. Returns an unregister function. */
  registerPane(binding: StagePaneBinding): (() => void) | undefined {
    const leaf = binding.viewport.closest<HTMLElement>("[data-layout-pane]");
    const tree = binding.viewport.closest<HTMLElement>("[data-scene-tab]");
    const pane = leaf?.dataset.layoutPane;
    const space = tree?.dataset.sceneSpace;
    const tabId = tree?.dataset.sceneTab;
    if (!pane || !space || !tabId) return undefined;
    const tab = tabKey(space, tabId);
    const remeasure = () => {
      if (this.#panes.get(tab, pane) === entry && this.#measure(entry)) this.relayout(false);
    };
    const observer = new ResizeObserver(remeasure);
    const shifts = new MutationObserver(remeasure);
    const entry: StagePane = {
      ...binding,
      pane,
      tab,
      insets: undefined,
      observer,
      shifts,
    };
    this.#panes.set(tab, pane, entry);
    observer.observe(binding.viewport);
    // Placeholder canvas resizes with rows/cols; host style (inline offset) changes also require re-measuring the origin.
    const marker = binding.viewport.querySelector("canvas[data-surface-pane]");
    if (marker) observer.observe(marker);
    shifts.observe(binding.viewport, {
      attributes: true,
      attributeFilter: ["style"],
      subtree: true,
    });
    this.#measure(entry);
    this.relayout();
    return () => {
      observer.disconnect();
      shifts.disconnect();
      if (this.#panes.get(tab, pane) === entry) this.#panes.delete(tab, pane);
      this.#presize.forget(entry);
      this.relayout();
    };
  }

  /** Measure viewport position inside its card (only while actually laid out); returns true if changed. */
  #measure(entry: StagePane): boolean {
    const viewport = entry.viewport;
    const leaf = viewport.closest<HTMLElement>("[data-layout-pane]");
    if (!leaf || !viewport.isConnected || !viewport.clientWidth) return false;
    const card = leaf.getBoundingClientRect();
    const box = viewport.getBoundingClientRect();
    const left = box.left + viewport.clientLeft;
    const top = box.top + viewport.clientTop;
    const marker = viewport.querySelector("canvas[data-surface-pane]")?.getBoundingClientRect();
    const cardElement = cardElementFor(leaf);
    if (entry.cardElement !== cardElement || !entry.cardRadius) {
      entry.cardElement = cardElement;
      entry.cardRadius = readCardRadius(cardElement);
    }
    const edges = {
      left: left - card.left,
      top: top - card.top,
      right: card.right - (left + viewport.clientWidth),
      bottom: card.bottom - (top + viewport.clientHeight),
    };
    const radius = clipRadiusFor(entry.cardRadius, edges);
    const next: PaneInsets = {
      ...edges,
      originX: marker ? marker.left - left : 8,
      originY: marker ? marker.top - top : 8,
      ...(radius && { radius }),
    };
    const chrome = paneChrome(leaf);
    this.#insets.measured(chrome, next);
    if (entry.insets?.chrome === chrome && samePaneInsets(entry.insets.insets, next)) return false;
    entry.insets = { chrome, insets: next };
    return true;
  }

  /** Relayout all tabs at the current stage size; reads stage dimensions first when `measure` is true (e.g. window resize). */
  relayout(measure = true): void {
    if (this.#disposed) return;
    if (measure) {
      const rect = this.#element.getBoundingClientRect();
      this.#size = { width: rect.width, height: rect.height };
    }
    const dpr = window.devicePixelRatio || 1;
    const stackRows = window.matchMedia?.(NARROW).matches ?? false;
    this.#stackRows = stackRows;
    const area = { ...this.#size, dpr, stackRows };
    // Measure viewport position inside its card and cell origin using the previous layout pass (only relative offsets matter, independent of the card positions written below).
    if (measure) for (const entry of this.#panes.values()) this.#measure(entry);
    const floors = stackRows ? this.#paneFloors() : undefined;
    const placements: SurfacePane[] = [];
    for (const [key, tab] of this.#tabs) {
      tab.geometry = layoutTab(
        { root: tab.root, expanded: tab.expanded, drafts: tab.drafts },
        {
          ...area,
          gap: tab.gap,
          ...(floors && { paneFloor: (pane) => floors.get(key, pane) ?? MIN_PANE_PIXELS }),
        },
      );
      for (const [pane, rect] of tab.geometry.panes) {
        const leaf = this.#leaves.get(key, pane);
        if (leaf) place(leaf, rect);
      }
      for (const divider of tab.geometry.dividers) this.#placeDivider(key, divider);
    }
    this.#fitContent();
    for (const [key, tab] of this.#tabs) {
      const geometry = tab.geometry;
      if (!geometry) continue;
      for (const [pane, rect] of geometry.panes) {
        const entry = this.#panes.get(key, pane);
        // Panes not yet laid out (never-shown background tabs) borrow measured insets from panes with matching chrome (SIGO-296: bottom status bar differs by one bar height),
        // computing grids first so background terminals can pre-size (SIGO-299).
        if (!entry) continue;
        const insets = this.#insets.insetsFor(
          entry.insets,
          paneChrome(this.#leaves.get(key, pane) ?? null),
        );
        if (!insets) continue;
        const clip = {
          x: rect.x + insets.left,
          y: rect.y + insets.top,
          width: Math.max(0, rect.width - insets.left - insets.right),
          height: Math.max(0, rect.height - insets.top - insets.bottom),
        };
        if (tab.presented)
          placements.push({
            renderer: entry.renderer,
            clip,
            origin: { x: insets.originX, y: insets.originY },
            ...(insets.radius && { radius: insets.radius }),
          });
        const measured = entry.cell();
        if (measured.width && measured.height) {
          entry.lastCell = measured;
          this.#typicalCell = measured;
        }
        // Never-shown panes (cells unmeasurable while view is hidden) borrow another pane's cell metrics (same font size setting),
        // computing grids first so the take-control target is ready immediately on first display (SIGO-290).
        const cell = entry.lastCell ?? this.#typicalCell;
        if (!cell) continue;
        if (this.#gridDeferred) continue;
        const grid = paneGridFor(clip, cell);
        entry.onGrid(grid);
        if (entry.presize) this.#presize.note(entry, grid, entry.presize);
      }
    }
    this.#placements = placements;
    this.#seq = this.#present(this.#paintChrome(dpr));
    this.last = {
      seq: this.#seq,
      width: this.#size.width,
      height: this.#size.height,
      panes: placements.length,
    };
  }

  /**
   * Narrow screen floor of each terminal pane (SIGO-354): its card chrome around the viewport plus a viewport of two whole cells, as for divider
   * drags. Read before any card position is written, so the layout pass still reads layout once.
   */
  #paneFloors(): TabTable<string, number> {
    const floors = new TabTable<string, number>();
    for (const entry of this.#panes.values()) {
      const insets = this.#insets.insetsFor(
        entry.insets,
        paneChrome(this.#leaves.get(entry.tab, entry.pane) ?? null),
      );
      if (!insets) continue;
      const viewport = minimumViewportSize(entry.viewport, true);
      floors.set(
        entry.tab,
        entry.pane,
        Math.max(MIN_PANE_PIXELS, Math.ceil(insets.top + insets.bottom + viewport)),
      );
    }
    return floors;
  }

  /**
   * Stacked panes that need more height than the stage has (narrow screen) stretch the stage to fit them, so the pane area scrolls the way the
   * flex layout did instead of overlapping cards. It stays set while the panes fit too: clearing it then would shrink the stretched stage and
   * stretch it again on the next relayout.
   */
  #fitContent() {
    let needed = 0;
    for (const tab of this.#tabs.values())
      if (tab.presented && tab.geometry) needed = Math.max(needed, tab.geometry.minHeight);
    const minHeight = needed > 0 ? `${needed}px` : "";
    if (this.#element.style.minHeight !== minHeight) this.#element.style.minHeight = minHeight;
  }

  /**
   * Watch a leaf for title bar changes (callback refs re-register leaves on every render, so observers are kept per element and pruned once the
   * element leaves the stage; disconnecting would drop records from the same commit).
   */
  #watch(leaf: HTMLElement) {
    if (this.#watchers.has(leaf)) return;
    const observer = new MutationObserver((records) => {
      if (records.some(touchesHeader)) this.#repaintChrome();
    });
    observer.observe(leaf, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      // Not `style`: the stage writes leaf positions on every relayout, which already repaints.
      attributeFilter: ["class", "hidden", "data-state", "data-focused", "data-status"],
    });
    this.#watchers.set(leaf, observer);
  }

  /**
   * Snapshot and paint the title bars of panes and the accent lines of dividers in the presented tab (reads layout, so card and divider positions
   * must already be written); disposes images no longer presented and observers of leaves no longer on the stage. Returns the chrome placements
   * for this frame.
   */
  #paintChrome(dpr: number): SurfaceChrome[] {
    const chrome: SurfaceChrome[] = [];
    const used = new Set<ChromeImage>();
    const draw = (tab: TabKey, key: string, snapshot: ChromeSnapshot, rect: Rect) => {
      let image = this.#chrome.get(tab, key);
      if (!image) {
        image = new ChromeImage(this.#surface);
        this.#chrome.set(tab, key, image);
      }
      used.add(image);
      chrome.push(
        image.update(snapshot, rect.x + snapshot.offsetX, rect.y + snapshot.offsetY, dpr),
      );
    };
    for (const [key, tab] of this.#tabs) {
      const geometry = tab.geometry;
      if (!tab.presented || !geometry) continue;
      for (const [pane, rect] of geometry.panes) {
        const leaf = this.#leaves.get(key, pane);
        const header =
          leaf && !leaf.hidden && leaf.querySelector<HTMLElement>(CHROME_HEADER_SELECTOR);
        const snapshot = header && snapshotChrome(header, leaf);
        if (snapshot) draw(key, `pane:${pane}`, snapshot, rect);
      }
      for (const divider of geometry.dividers) {
        const id = dividerKey(divider.splitId, divider.index);
        const element = this.#dividers.get(key, id);
        const snapshot = element && snapshotDivider(element);
        if (snapshot) draw(key, `divider:${id}`, snapshot, divider.rect);
      }
    }
    for (const [tab, pane, image] of this.#chrome.entries()) {
      if (used.has(image)) continue;
      image.dispose();
      this.#chrome.delete(tab, pane);
    }
    const leaves = new Set(this.#leaves.values());
    for (const [leaf, observer] of this.#watchers) {
      if (leaves.has(leaf)) continue;
      observer.disconnect();
      this.#watchers.delete(leaf);
    }
    return chrome;
  }

  /** Hand this frame to the canvas; once the first frame with title bars is on screen, hide DOM title bar ink in the same task (no frame shows both or neither). */
  #present(chrome: readonly SurfaceChrome[]): number {
    const seq = this.#surface.layout({ ...this.#size, panes: this.#placements, chrome });
    if (chrome.length && !this.#chromeShown) {
      this.#chromeShown = true;
      void this.#surface.whenPresented(seq).then(
        () => {
          if (!this.#disposed) this.#element.dataset.canvasChrome = "";
        },
        () => undefined,
      );
    }
    return seq;
  }

  /** Title bar content or theme changed without a relayout: repaint title bars against the current geometry. */
  #repaintChrome() {
    if (this.#disposed) return;
    this.#seq = this.#present(this.#paintChrome(window.devicePixelRatio || 1));
    if (this.last) this.last = { ...this.last, seq: this.#seq };
  }

  #placeDivider(tab: TabKey, divider: DividerGeometry) {
    const element = this.#dividers.get(tab, dividerKey(divider.splitId, divider.index));
    if (element) place(element, divider.rect);
  }

  /** Computed layout position of a pane card (for tests and dev instrumentation). */
  paneRect(tab: TabKey, pane: string): Rect | undefined {
    return this.#tabs.get(tab)?.geometry?.panes.get(pane);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    window.removeEventListener("resize", this.#onResize);
    cancelAnimationFrame(this.#fadeFrame);
    document.fonts?.removeEventListener("loadingdone", this.#onFonts);
    this.#element.removeEventListener("transitionend", this.#onTransition);
    this.#element.removeEventListener("transitionrun", this.#onTransitionRun);
    this.#observer.disconnect();
    this.#theme.disconnect();
    for (const observer of this.#watchers.values()) observer.disconnect();
    this.#watchers.clear();
    for (const image of this.#chrome.values()) image.dispose();
    this.#chrome.clear();
    delete this.#element.dataset.canvasChrome;
    this.#element.style.minHeight = "";
    for (const pane of this.#panes.values()) {
      pane.observer.disconnect();
      pane.shifts.disconnect();
    }
    this.#panes.clear();
    this.#presize.dispose();
    this.#surface.dispose();
  }
}

/** A mutation inside a title bar, or on an ancestor holding one (card focus restyles the title bar surface; a card remounted inside the leaf). */
/** Transitioned properties a title bar snapshot paints (geometry transitions are followed by relayout, not by repaint). */
const PAINTED_TRANSITION = /color|opacity|fill|stroke|shadow/;

/** A split divider (its `::after` paints the accent line). */
const DIVIDER_SELECTOR = ".layout-divider";

function isDivider(element: Element): boolean {
  return element.matches(DIVIDER_SELECTOR);
}

function touchesHeader(record: MutationRecord): boolean {
  const target = record.target instanceof Element ? record.target : record.target.parentElement;
  return target !== null && nearHeader(target);
}

/** Inside a pane title bar, or an ancestor of one (the card, whose background and radius the title bar backdrop copies). */
function nearHeader(element: Element): boolean {
  return (
    element.closest(CHROME_HEADER_SELECTOR) !== null ||
    element.querySelector(CHROME_HEADER_SELECTOR) !== null
  );
}

function place(element: HTMLElement, rect: Rect) {
  const style = element.style;
  style.left = `${rect.x}px`;
  style.top = `${rect.y}px`;
  style.width = `${rect.width}px`;
  style.height = `${rect.height}px`;
}

function readGap(element: HTMLElement): number {
  const value = Number.parseFloat(getComputedStyle(element).getPropertyValue("--pane-gap"));
  return Number.isFinite(value) ? value : 6;
}

function findNode(node: LayoutNode, id: string): LayoutNode | undefined {
  if (node.id === id) return node;
  for (const child of node.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return undefined;
}
