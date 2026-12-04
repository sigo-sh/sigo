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

function stubRect(element: HTMLElement, width: number, height: number) {
  vi.spyOn(element, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(0, 0, width, height),
  );
  Object.defineProperties(element, {
    clientWidth: { value: width, configurable: true },
    clientHeight: { value: height, configurable: true },
  });
}

function createStageFixture(initialWidth: number, height: number) {
  let stageWidth = initialWidth;
  const host = document.createElement("div");
  vi.spyOn(host, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(0, 0, stageWidth, height),
  );
  const tree = document.createElement("div");
  tree.dataset.sceneSpace = "space-1";
  tree.dataset.sceneTab = "tab-1";
  const leaf = document.createElement("div");
  leaf.dataset.layoutPane = "pane-1";
  stubRect(leaf, initialWidth, height);
  const viewport = document.createElement("div");
  viewport.className = "terminal-viewport";
  stubRect(viewport, initialWidth, height);
  leaf.append(viewport);
  tree.append(leaf);
  host.append(tree);
  document.body.append(host);

  const frames: SurfaceLayout[] = [];
  const renderer: TerminalRenderer = {
    attach: vi.fn(),
    configure: vi.fn(),
    overlay: vi.fn(),
    attachScreen: vi.fn(),
    status: Promise.resolve({ kind: "ready", backend: "webgl2" }),
    whenRendered: () => Promise.reject(new Error("unused in unit test")),
    readText: () => Promise.resolve(""),
    dispose: vi.fn(),
  };
  let seq = 0;
  const surface: TerminalRendererSurface = {
    attach: vi.fn(),
    createRenderer: () => renderer,
    layout: (frame) => {
      frames.push(frame);
      seq += 1;
      return seq;
    },
    whenPresented: () => Promise.resolve({ seq, drawMs: 0 }),
    dispose: vi.fn(),
  };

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
