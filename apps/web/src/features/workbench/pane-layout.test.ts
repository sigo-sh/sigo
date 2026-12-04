import type { LayoutNode } from "@sigo/layout/contract";
import { describe, expect, it } from "vitest";

import { layoutTab, paneGridFor } from "./pane-layout.ts";

const block = (id: string, weight?: number): LayoutNode => ({
  id,
  type: "block",
  ...(weight !== undefined && { size: { weight } }),
});
const row = (id: string, children: LayoutNode[], weight?: number): LayoutNode => ({
  id,
  type: "row",
  children,
  ...(weight !== undefined && { size: { weight } }),
});
const column = (id: string, children: LayoutNode[]): LayoutNode => ({
  id,
  type: "column",
  children,
});

describe("布局引擎：按布局树算窗格卡片与分隔线的几何（与原 flex 布局同义）", () => {
  it("单窗格四周留 gap，铺满其余空间", () => {
    const geometry = layoutTab({ root: block("a") }, { width: 800, height: 600, gap: 6, dpr: 1 });
    expect(geometry.panes.get("a")).toEqual({ x: 6, y: 6, width: 788, height: 588 });
    expect(geometry.dividers).toEqual([]);
  });

  it("左右分屏按权重分去掉分隔线后的空间，分隔线占 gap 那么宽", () => {
    const geometry = layoutTab(
      { root: row("r", [block("a", 1), block("b", 3)]) },
      { width: 412, height: 300, gap: 6, dpr: 2 },
    );
    // Content area width 400, divider 6, remaining 394: 1/4 = 98.5, 3/4 = 295.5.
    expect(geometry.panes.get("a")).toEqual({ x: 6, y: 6, width: 98.5, height: 288 });
    expect(geometry.panes.get("b")).toEqual({ x: 110.5, y: 6, width: 295.5, height: 288 });
    expect(geometry.dividers).toEqual([
      {
        splitId: "r",
        index: 0,
        vertical: false,
        rect: { x: 104.5, y: 6, width: 6, height: 288 },
        before: 98.5,
        after: 295.5,
      },
    ]);
  });

  it("边按设备像素取整：2x 下落在半像素，1x 下落到整像素，两侧窗格不留缝也不重叠", () => {
    const tree = { root: row("r", [block("a"), block("b"), block("c")]) };
    const half = layoutTab(tree, { width: 100, height: 50, gap: 4, dpr: 2 });
    const whole = layoutTab(tree, { width: 100, height: 50, gap: 4, dpr: 1 });
    for (const geometry of [half, whole]) {
      const a = geometry.panes.get("a");
      const b = geometry.panes.get("b");
      const first = geometry.dividers[0];
      if (!a || !b || !first) throw new Error("缺几何");
      expect(a.x + a.width).toBe(first.rect.x);
      expect(first.rect.x + first.rect.width).toBe(b.x);
    }
    // (92 - 8) / 3 = 28 -> first right edge 4 + 28 = 32 (exact); second runs from 36 to 64.
    expect(whole.panes.get("b")).toEqual({ x: 36, y: 4, width: 28, height: 42 });
    const odd = layoutTab(tree, { width: 101, height: 50, gap: 4, dpr: 2 });
    // (93 - 8) / 3 = 28.333... -> right edge 32.333... snaps to 32.5 (device pixel grid at 2x).
    expect(odd.panes.get("a")?.width).toBe(28.5);
  });

  it("嵌套：上下分屏里再左右分", () => {
    const geometry = layoutTab(
      { root: column("c", [block("top"), row("r", [block("l"), block("rr")])]) },
      { width: 212, height: 212, gap: 6, dpr: 1 },
    );
    expect(geometry.panes.get("top")).toEqual({ x: 6, y: 6, width: 200, height: 97 });
    expect(geometry.panes.get("l")).toEqual({ x: 6, y: 109, width: 97, height: 97 });
    expect(geometry.panes.get("rr")).toEqual({ x: 109, y: 109, width: 97, height: 97 });
    expect(geometry.dividers.map(({ splitId, vertical }) => [splitId, vertical])).toEqual([
      ["c", true],
      ["r", false],
    ]);
  });

  it("窄屏时左右分屏改为上下排（同 max-width: 680px 的样式）", () => {
    const geometry = layoutTab(
      { root: row("r", [block("a"), block("b")]) },
      { width: 312, height: 412, gap: 6, dpr: 1, stackRows: true },
    );
    expect(geometry.panes.get("a")).toEqual({ x: 6, y: 6, width: 300, height: 197 });
    expect(geometry.dividers[0]?.vertical).toBe(true);
  });

  it("放大一个窗格时只有它，铺满；其余窗格与分隔线不出现", () => {
    const geometry = layoutTab(
      { root: row("r", [block("a"), block("b")]), expanded: "b" },
      { width: 412, height: 300, gap: 6, dpr: 1 },
    );
    expect([...geometry.panes.keys()]).toEqual(["b"]);
    expect(geometry.panes.get("b")).toEqual({ x: 6, y: 6, width: 400, height: 288 });
    expect(geometry.dividers).toEqual([]);
  });

  it("拖动草稿覆盖这一组的权重；布局里的权重变了（写回后）草稿失效", () => {
    const root = row("r", [block("a"), block("b")]);
    const area = { width: 412, height: 300, gap: 6, dpr: 2 };
    const drafted = layoutTab({ root, drafts: new Map([["r", draft(root, [1, 3])]]) }, area);
    expect(drafted.panes.get("a")?.width).toBe(98.5);
    const stored = row("r", [block("a", 2), block("b", 2)]);
    const stale = layoutTab({ root: stored, drafts: new Map([["r", draft(root, [1, 3])]]) }, area);
    expect(stale.panes.get("a")?.width).toBe(197);
  });

  it("面积放不下时窗格尺寸不为负", () => {
    const geometry = layoutTab(
      { root: row("r", [block("a"), block("b")]) },
      { width: 10, height: 10, gap: 6, dpr: 1 },
    );
    for (const rect of geometry.panes.values()) {
      expect(rect.width).toBeGreaterThanOrEqual(0);
      expect(rect.height).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("窗格行列：视口内尺寸扣掉四周 8px 留白后按格子算（同 preferredGrid）", () => {
  it("向下取整，至少 2 列 2 行", () => {
    expect(paneGridFor({ width: 816, height: 416 }, { width: 8, height: 16 })).toEqual({
      cols: 100,
      rows: 25,
    });
    expect(paneGridFor({ width: 823, height: 431 }, { width: 8, height: 16 })).toEqual({
      cols: 100,
      rows: 25,
    });
    expect(paneGridFor({ width: 10, height: 10 }, { width: 8, height: 16 })).toEqual({
      cols: 2,
      rows: 2,
    });
  });
});

function draft(root: LayoutNode, weights: number[]) {
  return { base: root.children?.map((child) => child.size?.weight ?? 1) ?? [], weights };
}
