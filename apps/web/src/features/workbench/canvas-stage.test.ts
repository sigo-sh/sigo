import type { LayoutNode } from "@sigo/layout/contract";
import type {
  SurfaceLayout,
  TerminalRenderer,
  TerminalRendererSurface,
} from "@sigo/terminal-renderer/client";
import { afterEach, describe, expect, test, vi } from "vitest";

import { CanvasStage, tabKey } from "./canvas-stage.ts";

// Stage tab key (SIGO-282 review A9): structured Space + Tab pair; the same pair always returns the same key (usable as Map key or effect dependency),
// and reading Space does not rely on string parsing.
describe("tabKey", () => {
  test("returns the same key object for the same Space and Tab pair", () => {
    const key = tabKey("space-1", "tab-1");
    expect(tabKey("space-1", "tab-1")).toBe(key);
    expect(key).toEqual({ space: "space-1", tab: "tab-1" });
  });

  test("separates distinct pairs even when IDs contain delimiter characters", () => {
    expect(tabKey("a", "b,c")).not.toBe(tabKey("a,b", "c"));
    expect(tabKey('["a"', '"b"]')).not.toBe(tabKey("a", "b"));
    expect(tabKey("a", "b")).not.toBe(tabKey("b", "a"));
  });
});

function stubBox(
  element: HTMLElement,
  rect: { left?: number; top?: number; width: number; height: number },
  client?: { width?: number; height?: number },
) {
  const left = rect.left ?? 0;
  const top = rect.top ?? 0;
  vi.spyOn(element, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(left, top, rect.width, rect.height),
  );
  Object.defineProperties(element, {
    clientWidth: { value: client?.width ?? rect.width, configurable: true },
    clientHeight: { value: client?.height ?? rect.height, configurable: true },
  });
}

function createMockRenderer(): TerminalRenderer {
  return {
    attach: vi.fn(),
    configure: vi.fn(),
    overlay: vi.fn(),
    attachScreen: vi.fn(),
    putKittyImage: vi.fn(),
    status: Promise.resolve({ kind: "ready" }),
    whenRendered: () => Promise.reject(new Error("unused in unit test")),
    readText: () => Promise.resolve(""),
    observePresented: () => () => undefined,
    dispose: vi.fn(),
  };
}

function createMockSurface(defaultRenderer: TerminalRenderer) {
  const frames: SurfaceLayout[] = [];
  let seq = 0;
  const surface: TerminalRendererSurface = {
    attach: vi.fn(),
    createRenderer: () => defaultRenderer,
    createImage: () => ({ update: vi.fn(), dispose: vi.fn() }),
    layout: (frame) => {
      frames.push(frame);
      seq += 1;
      return seq;
    },
    whenPresented: () => Promise.resolve({ seq, drawMs: 0 }),
    dispose: vi.fn(),
  };
  return { surface, frames };
}

function createCardTree(options: {
  space: string;
  tab: string;
  pane: string;
  radius: string;
  cardKind?: "pane-card" | "terminal-view";
  chrome?: string;
  hidden?: boolean;
  leafSize?: { width: number; height: number };
  viewportBox?: { left?: number; top?: number; width: number; height: number };
  viewportClient?: { width?: number; height?: number };
}) {
  const tree = document.createElement("div");
  tree.dataset.sceneSpace = options.space;
  tree.dataset.sceneTab = options.tab;
  if (options.hidden) tree.hidden = true;
  const leaf = document.createElement("div");
  leaf.dataset.layoutPane = options.pane;
  if (options.leafSize) stubBox(leaf, options.leafSize);
  const card = document.createElement(options.cardKind === "terminal-view" ? "div" : "section");
  if (options.cardKind === "terminal-view") card.className = "terminal-view";
  else card.dataset.slot = "pane-card";
  if (options.chrome !== undefined) card.dataset.paneChrome = options.chrome;
  card.style.borderRadius = options.radius;
  const viewport = document.createElement("div");
  viewport.className = "terminal-viewport";
  stubBox(viewport, options.viewportBox ?? { width: 0, height: 0 }, options.viewportClient);
  card.append(viewport);
  leaf.append(card);
  tree.append(leaf);
  return { tree, leaf, card, viewport };
}

function createStageFixture(initialWidth: number, height: number) {
  let stageWidth = initialWidth;
  const host = document.createElement("div");
  vi.spyOn(host, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(0, 0, stageWidth, height),
  );
  const { tree, leaf, viewport } = createCardTree({
    space: "space-1",
    tab: "tab-1",
    pane: "pane-1",
    radius: "0px",
    leafSize: { width: initialWidth, height },
    viewportBox: { width: initialWidth, height },
  });
  host.append(tree);
  document.body.append(host);

  const renderer = createMockRenderer();
  const { surface, frames } = createMockSurface(renderer);

  const stage = new CanvasStage(host, surface);
  const root: LayoutNode = { type: "block", id: "pane-1", content: { terminal: "term-1" } };
  const key = tabKey("space-1", "tab-1");
  stage.setTab(key, { element: tree, root, expanded: undefined, presented: true });
  stage.registerLeaf(key, "pane-1", leaf);

  return {
    stage,
    renderer,
    viewport,
    frames,
    setWidth(next: number) {
      stageWidth = next;
    },
  };
}

describe("CanvasStage corner radius", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  test("forwards only flush card corners as pane radius and caches card style across relayouts", () => {
    const host = document.createElement("div");
    stubBox(host, { width: 800, height: 600 });
    const { tree, leaf, card, viewport } = createCardTree({
      space: "space-1",
      tab: "tab-1",
      pane: "pane-1",
      radius: "16px",
      leafSize: { width: 788, height: 588 },
      viewportBox: { left: 0, top: 32, width: 788, height: 556 },
    });
    host.append(tree);
    document.body.append(host);

    const renderer = createMockRenderer();
    const { surface, frames } = createMockSurface(renderer);
    const stage = new CanvasStage(host, surface);
    const key = tabKey("space-1", "tab-1");
    stage.setTab(key, {
      element: tree,
      root: { type: "block", id: "pane-1", content: { terminal: "term-1" } },
      expanded: undefined,
      presented: true,
    });
    stage.registerLeaf(key, "pane-1", leaf);

    const styleSpy = vi.spyOn(window, "getComputedStyle");
    stage.registerPane({
      renderer,
      viewport,
      cell: () => ({ width: 10, height: 20 }),
      onGrid: vi.fn(),
    });

    expect(frames.at(-1)?.panes[0]?.radius).toEqual({ tl: 0, tr: 0, br: 16, bl: 16 });
    expect(styleSpy.mock.calls.filter(([el]) => el === card)).toHaveLength(1);

    // Repeated relayout frames (e.g. sidebar animation / divider drag) must not re-read computed style on the card.
    stage.relayout();
    stage.relayout();
    expect(styleSpy.mock.calls.filter(([el]) => el === card)).toHaveLength(1);

    stage.dispose();
  });

  test("zeroes bottom corners when a footer is present and right corner when a scrollbar gutter exists", () => {
    const host = document.createElement("div");
    stubBox(host, { width: 800, height: 600 });
    const { tree, leaf, viewport } = createCardTree({
      space: "space-1",
      tab: "tab-1",
      pane: "pane-1",
      radius: "16px",
      leafSize: { width: 788, height: 588 },
      viewportBox: { left: 0, top: 32, width: 788, height: 556 },
      viewportClient: { width: 776, height: 556 },
    });
    host.append(tree);
    document.body.append(host);

    const renderer = createMockRenderer();
    const { surface, frames } = createMockSurface(renderer);
    const stage = new CanvasStage(host, surface);
    const key = tabKey("space-1", "tab-1");
    stage.setTab(key, {
      element: tree,
      root: { type: "block", id: "pane-1", content: { terminal: "term-1" } },
      expanded: undefined,
      presented: true,
    });
    stage.registerLeaf(key, "pane-1", leaf);
    stage.registerPane({
      renderer,
      viewport,
      cell: () => ({ width: 10, height: 20 }),
      onGrid: vi.fn(),
    });
    expect(frames.at(-1)?.panes[0]?.radius).toEqual({ tl: 0, tr: 0, br: 0, bl: 16 });

    // Footer appears below viewport (36px bottom inset): both bottom corners drop to square.
    stubBox(viewport, { left: 0, top: 32, width: 788, height: 520 }, { width: 788, height: 520 });
    stage.relayout();
    expect(frames.at(-1)?.panes[0]?.radius).toBeUndefined();

    stage.dispose();
  });

  test("reads corner radius from standalone .terminal-view cards when no PaneCard wrapper exists", () => {
    const host = document.createElement("div");
    stubBox(host, { width: 800, height: 600 });
    const { tree, leaf, viewport } = createCardTree({
      space: "terminal-page",
      tab: "term-1",
      pane: "terminal-page",
      cardKind: "terminal-view",
      radius: "12px",
      leafSize: { width: 788, height: 588 },
      viewportBox: { left: 0, top: 44, width: 788, height: 544 },
    });
    host.append(tree);
    document.body.append(host);

    const renderer = createMockRenderer();
    const { surface, frames } = createMockSurface(renderer);
    const stage = new CanvasStage(host, surface);
    const key = tabKey("terminal-page", "term-1");
    stage.setTab(key, {
      element: tree,
      root: { type: "block", id: "terminal-page", content: { terminal: "term-1" } },
      expanded: undefined,
      presented: true,
    });
    stage.registerLeaf(key, "terminal-page", leaf);
    stage.registerPane({
      renderer,
      viewport,
      cell: () => ({ width: 10, height: 20 }),
      onGrid: vi.fn(),
    });
    expect(frames.at(-1)?.panes[0]?.radius).toEqual({ tl: 0, tr: 0, br: 12, bl: 12 });

    stage.dispose();
  });

  test("borrows matching chrome radius synchronously on first present of never-shown background tabs", () => {
    const host = document.createElement("div");
    stubBox(host, { width: 800, height: 600 });

    const plainVisible = createCardTree({
      space: "space-1",
      tab: "tab-1",
      pane: "pane-1",
      chrome: "",
      radius: "16px",
      leafSize: { width: 788, height: 588 },
      viewportBox: { left: 0, top: 32, width: 788, height: 556 },
    });
    const barredVisible = createCardTree({
      space: "space-1",
      tab: "tab-bar",
      pane: "pane-bar",
      chrome: "attention",
      radius: "16px",
      leafSize: { width: 788, height: 588 },
      viewportBox: { left: 0, top: 32, width: 788, height: 520 },
    });
    const plainHidden = createCardTree({
      space: "space-2",
      tab: "tab-2",
      pane: "pane-2",
      chrome: "",
      radius: "16px",
      hidden: true,
    });
    const barredHidden = createCardTree({
      space: "space-3",
      tab: "tab-3",
      pane: "pane-3",
      chrome: "attention",
      radius: "16px",
      hidden: true,
    });

    host.append(plainVisible.tree, barredVisible.tree, plainHidden.tree, barredHidden.tree);
    document.body.append(host);

    const rendererPlainA = createMockRenderer();
    const rendererBarA = createMockRenderer();
    const rendererPlainB = createMockRenderer();
    const rendererBarB = createMockRenderer();
    const { surface, frames } = createMockSurface(rendererPlainA);

    const stage = new CanvasStage(host, surface);
    const keyPlainA = tabKey("space-1", "tab-1");
    const keyBarA = tabKey("space-1", "tab-bar");
    const keyPlainB = tabKey("space-2", "tab-2");
    const keyBarB = tabKey("space-3", "tab-3");
    const register = (
      key: ReturnType<typeof tabKey>,
      item: ReturnType<typeof createCardTree>,
      pane: string,
      renderer: TerminalRenderer,
      presented: boolean,
      cell: { width: number; height: number },
    ) => {
      stage.setTab(key, {
        element: item.tree,
        root: { type: "block", id: pane, content: { terminal: pane } },
        expanded: undefined,
        presented,
      });
      stage.registerLeaf(key, pane, item.leaf);
      stage.registerPane({ renderer, viewport: item.viewport, cell: () => cell, onGrid: vi.fn() });
    };

    register(keyPlainA, plainVisible, "pane-1", rendererPlainA, true, { width: 10, height: 20 });
    register(keyBarA, barredVisible, "pane-bar", rendererBarA, false, { width: 10, height: 20 });
    register(keyPlainB, plainHidden, "pane-2", rendererPlainB, false, { width: 0, height: 0 });
    register(keyBarB, barredHidden, "pane-3", rendererBarB, false, { width: 0, height: 0 });

    frames.length = 0;
    stage.present(keyPlainB);
    expect(frames).toHaveLength(1);
    expect(frames[0]?.panes[0]?.renderer).toBe(rendererPlainB);
    expect(frames[0]?.panes[0]?.radius).toEqual({ tl: 0, tr: 0, br: 16, bl: 16 });

    frames.length = 0;
    stage.present(keyBarB);
    expect(frames).toHaveLength(1);
    expect(frames[0]?.panes[0]?.renderer).toBe(rendererBarB);
    expect(frames[0]?.panes[0]?.radius).toBeUndefined();

    stage.dispose();
  });
});

describe("CanvasStage.setGridDeferred", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  test("keeps updating surface layout while deferred and flushes one final onGrid when resumed", () => {
    const { stage, renderer, viewport, frames, setWidth } = createStageFixture(800, 600);
    const grids: Array<{ cols: number; rows: number }> = [];
    const presizes: Array<{ cols: number; rows: number }> = [];
    stage.registerPane({
      renderer,
      viewport,
      cell: () => ({ width: 10, height: 20 }),
      onGrid: (grid) => grids.push(grid),
      presize: (grid) => {
        presizes.push(grid);
        return Promise.resolve();
      },
    });
    expect(grids.at(-1)).toEqual({ cols: 77, rows: 28 });
    grids.length = 0;
    frames.length = 0;

    stage.setGridDeferred(true);
    setWidth(900);
    stage.relayout();
    setWidth(1000);
    stage.relayout();
    setWidth(1064);
    stage.relayout();

    expect(frames.map((frame) => frame.width)).toEqual([900, 1000, 1064]);
    expect(grids).toEqual([]);
    expect(presizes).toEqual([]);

    stage.setGridDeferred(false);
    expect(grids).toEqual([{ cols: 103, rows: 28 }]);

    stage.dispose();
  });
});
