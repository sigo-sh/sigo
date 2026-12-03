// 单画布舞台（ADR-0028，SIGO-286）：工作台主区一块画布、一个布局引擎，React-free。
// - 布局引擎（pane-layout.ts）在这里为窗口内全部已挂载的标签算窗格几何；
// - 同一次重排里同步做三件事：给 DOM 卡片与分隔线写位置（窗格标题栏在卡片里，跟着走）、把可见标签的窗格位置整份
//   交给单画布（渲染模块收到即画）、把每个窗格的行列告诉它的连接（前台持有输入权的终端当场改 PTY 尺寸）。
// - 后台标签的终端不跟每次重排改尺寸：行列连续约 1 s 不变后按布局预定（pane-presize.ts，SIGO-299，ADR-0016
//   2026-12-03 修订），与 herdr-app 的 fit_hidden_tabs 同构。
// - 重排的触发：窗口 resize 事件（帧开头，先于布局）、舞台 ResizeObserver（侧栏收起等）、拖动分隔线（pointermove
//   里同步）、标签树或可见性变了（React 提交后的 layout effect 里同步）。
// 主区以外（单个终端页）不经这里，窗格仍各自一块画布。
import type { LayoutNode } from "@sigo/layout/contract";
import type {
  SurfacePane,
  TerminalRenderer,
  TerminalRendererSurface,
} from "@sigo/terminal-renderer/client";
import type { TerminalGrid } from "@sigo/terminals/contract";

import {
  PaneInsetsMemory,
  paneChrome,
  type MeasuredInsets,
  type PaneInsets,
} from "./pane-insets.ts";
import {
  layoutTab,
  paneGridFor,
  storedWeights,
  type DividerGeometry,
  type Rect,
  type SplitDraft,
  type TabGeometry,
} from "./pane-layout.ts";
import { PresizePlanner, type PresizeRun } from "./pane-presize.ts";
import { MIN_PANE_PIXELS, type DragStart } from "./split-weights.ts";

/** 一个标签交给舞台的输入。 */
export interface StageTab {
  readonly root: LayoutNode;
  readonly expanded: string | undefined;
  /** 前台可见（不是准备槽里的、不是后台保留的）：只有它的窗格画在画布上。 */
  readonly presented: boolean;
  /** 标签的树元素（`.workspace-tree`）：读卡片间距。 */
  readonly element: HTMLElement;
}

/** 窗格连接交给舞台的东西。 */
export interface StagePaneBinding {
  readonly renderer: TerminalRenderer;
  /** 外层视口（`.terminal-viewport`）：量它在卡片里的内边距与画面原点。 */
  readonly viewport: HTMLElement;
  /** 格子度量（视图挂上之前为 0）。 */
  cell(): { readonly width: number; readonly height: number };
  /** 布局引擎给出这个窗格的行列（每次重排都给，调用方自己比较）。 */
  onGrid(grid: TerminalGrid): void;
  /**
   * 就地切场景时窗格所在的标签换到前台（true）或后台（false）：在 `present()` 里同步调，先于画布重排。
   * 窗格借此在同一任务里获得注意（接管）并排好视口，画布这一帧就按排好的位置画（SIGO-290）。
   */
  onPresented?(presented: boolean): void;
  /**
   * 几何稳定后按布局预定这个终端的 PTY 尺寸（SIGO-299）：后台挂着的本机终端提前改尺寸，程序在看不见的地方重画。
   * 前台的、别的设备持有的、远程电脑的由连接自己跳过。
   */
  presize?: PresizeRun;
  /**
   * 点开前尺寸仍不一致（别的客户端收回过、刚挂上未及预定）：按布局改尺寸并等程序重画完。已一致返回 undefined。
   * `signal` 中止时（又点了别处）撤掉这次准备。
   */
  prepare?(signal: AbortSignal): Promise<void> | undefined;
}

/** 卡片里视口的位置：视口内容盒相对卡片四边的距离，画面原点相对视口内容盒的位置（CSS 像素）。 */
interface StagePane extends StagePaneBinding {
  /** 布局里的窗格 id。 */
  readonly pane: string;
  /** 所在标签。 */
  readonly tab: TabKey;
  insets: MeasuredInsets | undefined;
  /** 最近一次量到的字格（隐藏的视图量不出字格，沿用这份）。 */
  lastCell?: { width: number; height: number };
  readonly observer: ResizeObserver;
  /** 画布宿主的行内偏移（跟随底部、回看）改了：格子原点跟着变。 */
  readonly shifts: MutationObserver;
}

interface TabState extends Omit<StageTab, "presented"> {
  presented: boolean;
  /** React 上次报的显隐（与 `presented` 不同时是 `present()` 就地换过、React 还没跟上）。 */
  reported: boolean;
  readonly drafts: Map<string, SplitDraft>;
  geometry: TabGeometry | undefined;
  gap: number;
}

/** 重排一次的读数（逐帧采样、开发埋点用）。 */
export interface StageReport {
  readonly seq: number;
  readonly width: number;
  readonly height: number;
  readonly panes: number;
}

const NARROW = "(max-width: 680px)";

/**
 * 舞台里一个标签的键：Space 与标签 id。同一对总是同一个对象（按对驻留），可直接作 Map 键与 effect 依赖。驻留表
 * 只随窗口里出现过的标签增长。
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

/** 两级键的表：标签 → 标签里的 id → 值。 */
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

  clear(): void {
    this.#tabs.clear();
  }
}

/** 分隔线在标签里的键：所在拆分与序号。 */
function dividerKey(splitId: string, index: number) {
  return `${index}:${splitId}`;
}

function same(a: PaneInsets | undefined, b: PaneInsets) {
  return (
    !!a && (Object.keys(b) as (keyof PaneInsets)[]).every((key) => Math.abs(a[key] - b[key]) < 0.25)
  );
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
  /** 最近量到的字格（各窗格同一份字号设置）。 */
  #typicalCell: { width: number; height: number } | undefined;
  #size = { width: 0, height: 0 };
  #seq = 0;
  #disposed = false;
  readonly #presize = new PresizePlanner<StagePane>({
    schedule(ms, run) {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
    rank: (pane) => this.#rank(pane),
  });
  /** 最近一次重排（逐帧采样读它）。 */
  last: StageReport | undefined;

  constructor(element: HTMLElement, surface: TerminalRendererSurface) {
    this.#element = element;
    this.#surface = surface;
    surface.attach(element);
    this.#observer = new ResizeObserver(() => this.relayout());
    this.#observer.observe(element);
    window.addEventListener("resize", this.#onResize);
  }

  get surface(): TerminalRendererSurface {
    return this.#surface;
  }

  /** 窗口尺寸变了：帧开头就按舞台新尺寸重排（读一次布局），不等 ResizeObserver。 */
  readonly #onResize = () => this.relayout(true);

  setTab(key: TabKey, tab: StageTab): void {
    const previous = this.#tabs.get(key);
    // 显隐只在 React 自己的值变了时才采用：`present()` 就地换过场景后，React 按延后的选中态重渲染之前报的仍是
    // 旧值，不能把画面拉回旧场景（SIGO-290）。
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
   * 就地切场景（SIGO-290）：在点击的处理函数里同步把 `key` 这个标签换到前台——标签树的显隐与画布布局在同一个
   * 任务里改，随后 React 按选中态重渲染时得到同样的结果（setTab 比较后不再重排）。`undefined` 时全部藏起
   * （切到没有标签的 Space）。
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
    // 换到前台的窗格先同步接管、排好视口（隐藏时没排过版），画布再按排好的位置重排；换到后台的撤掉注意。
    for (const entry of this.#panes.values()) {
      const shown = changed.get(entry.tab);
      if (shown !== undefined) entry.onPresented?.(shown);
    }
    this.relayout();
  }

  /**
   * 点开 `key` 这个标签之前（SIGO-299 兜底）：标签里尺寸仍不一致的终端按布局改尺寸、等程序重画完。全部已一致时返回
   * undefined（当帧切过去）；等待上限由调用方给。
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

  /** 预定的先后：当前标签、当前 Space 的其他标签、其余。 */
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

  /** 舞台所在的工作台层藏起来（单终端页、别的 core 在前）或露出：藏起时不预定后台终端尺寸。露出时重排一次。 */
  setActive(active: boolean): void {
    this.#presize.setActive(active);
    if (active) this.relayout();
  }

  /** 拖动分隔线的草稿：同步重排（卡片、画布与行列在同一个 pointermove 里改）。 */
  setDraft(tab: TabKey, splitId: string, weights: readonly number[]): void {
    const state = this.#tabs.get(tab);
    const node = state && findNode(state.root, splitId);
    if (!state || !node) return;
    state.drafts.set(splitId, { base: storedWeights(node), weights });
    this.relayout();
  }

  /** 起拖时分隔线两侧的尺寸与下限（引擎几何，不读 DOM）。 */
  dragStart(
    tab: TabKey,
    splitId: string,
    index: number,
  ): (DragStart & { vertical: boolean }) | undefined {
    const state = this.#tabs.get(tab);
    const node = state && findNode(state.root, splitId);
    const divider = state?.geometry?.dividers.find(
      (item) => item.splitId === splitId && item.index === index,
    );
    if (!state || !node || !divider) return undefined;
    const draft = state.drafts.get(splitId);
    const stored = storedWeights(node);
    const weights =
      draft && draft.base.every((weight, at) => weight === stored[at]) ? draft.weights : stored;
    return {
      vertical: divider.vertical,
      index,
      weights,
      before: divider.before,
      after: divider.after,
      minBefore: MIN_PANE_PIXELS,
      minAfter: MIN_PANE_PIXELS,
    };
  }

  registerLeaf(tab: TabKey, pane: string, element: HTMLElement | null): void {
    if (!element) {
      this.#leaves.delete(tab, pane);
      return;
    }
    this.#leaves.set(tab, pane, element);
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

  /** 窗格连接挂上画面：按视口所在的卡片找到它在布局里的位置。返回解除登记的函数。 */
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
    // 占位画布随行列变尺寸；宿主的 style（行内偏移）变了也要重量原点。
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

  /** 量视口在卡片里的位置（只在视口真的排着版时）；变了返回 true。 */
  #measure(entry: StagePane): boolean {
    const viewport = entry.viewport;
    const leaf = viewport.closest<HTMLElement>("[data-layout-pane]");
    if (!leaf || !viewport.isConnected || !viewport.clientWidth) return false;
    const card = leaf.getBoundingClientRect();
    const box = viewport.getBoundingClientRect();
    const left = box.left + viewport.clientLeft;
    const top = box.top + viewport.clientTop;
    const marker = viewport.querySelector("canvas[data-surface-pane]")?.getBoundingClientRect();
    const next: PaneInsets = {
      left: left - card.left,
      top: top - card.top,
      right: card.right - (left + viewport.clientWidth),
      bottom: card.bottom - (top + viewport.clientHeight),
      originX: marker ? marker.left - left : 8,
      originY: marker ? marker.top - top : 8,
    };
    const chrome = paneChrome(leaf);
    this.#insets.measured(chrome, next);
    if (entry.insets?.chrome === chrome && same(entry.insets.insets, next)) return false;
    entry.insets = { chrome, insets: next };
    return true;
  }

  /** 按当前舞台尺寸重排全部标签；`measure` 时先读一次舞台尺寸（窗口 resize 事件里）。 */
  relayout(measure = true): void {
    if (this.#disposed) return;
    if (measure) {
      const rect = this.#element.getBoundingClientRect();
      this.#size = { width: rect.width, height: rect.height };
    }
    const dpr = window.devicePixelRatio || 1;
    const stackRows = window.matchMedia?.(NARROW).matches ?? false;
    const area = { ...this.#size, dpr, stackRows };
    // 视口在卡片里的位置与格子原点按上一次排版量（只看相对卡片的偏移，与这次写的卡片位置无关）。
    if (measure) for (const entry of this.#panes.values()) this.#measure(entry);
    const placements: SurfacePane[] = [];
    for (const [key, tab] of this.#tabs) {
      tab.geometry = layoutTab(
        { root: tab.root, expanded: tab.expanded, drafts: tab.drafts },
        { ...area, gap: tab.gap },
      );
      for (const [pane, rect] of tab.geometry.panes) {
        const leaf = this.#leaves.get(key, pane);
        if (leaf) place(leaf, rect);
      }
      for (const divider of tab.geometry.dividers) this.#placeDivider(key, divider);
    }
    for (const [key, tab] of this.#tabs) {
      const geometry = tab.geometry;
      if (!geometry) continue;
      for (const [pane, rect] of geometry.panes) {
        const entry = this.#panes.get(key, pane);
        // 没排过版的窗格（从没显示过的后台标签）借同外观的窗格量到的留边（SIGO-296：底部状态条差一行条高），
        // 行列先按它算，后台终端按它预定尺寸（SIGO-299）。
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
          });
        const measured = entry.cell();
        if (measured.width && measured.height) {
          entry.lastCell = measured;
          this.#typicalCell = measured;
        }
        // 从没显示过的窗格（视图隐藏时量不到格子）借别的窗格的格子：字号同一份设置，行列先按它算，
        // 首次显示时接管目标当场就有（SIGO-290）。
        const cell = entry.lastCell ?? this.#typicalCell;
        if (!cell) continue;
        const grid = paneGridFor(clip, cell);
        entry.onGrid(grid);
        if (entry.presize) this.#presize.note(entry, grid, entry.presize);
      }
    }
    this.#seq = this.#surface.layout({ ...this.#size, panes: placements });
    this.last = {
      seq: this.#seq,
      width: this.#size.width,
      height: this.#size.height,
      panes: placements.length,
    };
  }

  #placeDivider(tab: TabKey, divider: DividerGeometry) {
    const element = this.#dividers.get(tab, dividerKey(divider.splitId, divider.index));
    if (element) place(element, divider.rect);
  }

  /** 布局给出的某个窗格卡片位置（测试与开发埋点）。 */
  paneRect(tab: TabKey, pane: string): Rect | undefined {
    return this.#tabs.get(tab)?.geometry?.panes.get(pane);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    window.removeEventListener("resize", this.#onResize);
    this.#observer.disconnect();
    for (const pane of this.#panes.values()) {
      pane.observer.disconnect();
      pane.shifts.disconnect();
    }
    this.#panes.clear();
    this.#presize.dispose();
    this.#surface.dispose();
  }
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
