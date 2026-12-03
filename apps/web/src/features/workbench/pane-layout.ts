// 布局引擎（ADR-0028，SIGO-286）：在客户端按布局树为一个标签算窗格卡片与分隔线的几何，React-free。
// 与原 flex 布局同义：外圈留 gap；row / column 的子节点按权重（没写按 1）分去掉分隔线后的主轴空间，分隔线占 gap
// 那么宽；窄屏时 row 也竖排（同 styles.css 的 max-width: 680px）；放大一个窗格时只有它，铺满。
// 所有边落在设备像素格上：卡片（DOM）与画布上的窗格矩形用同一组数，同帧应用时两者逐像素对齐。
import type { LayoutNode } from "@sigo/layout/contract";

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface DividerGeometry {
  readonly splitId: string;
  /** 分隔线左（上）侧子节点的序号。 */
  readonly index: number;
  /** 分隔线两侧沿竖直方向排（column，或窄屏下的 row）。 */
  readonly vertical: boolean;
  readonly rect: Rect;
  /** 分隔线两侧子节点的主轴尺寸（拖动换算用，同 measureDivider）。 */
  readonly before: number;
  readonly after: number;
}

export interface TabGeometry {
  readonly panes: ReadonlyMap<string, Rect>;
  readonly dividers: readonly DividerGeometry[];
}

/** 拖动中的草稿权重：只在这一组的布局权重仍是 `base` 时有效（写回后新快照带来新权重，草稿自然失效）。 */
export interface SplitDraft {
  readonly base: readonly number[];
  readonly weights: readonly number[];
}

export interface TabLayoutInput {
  readonly root: LayoutNode;
  readonly expanded?: string | undefined;
  readonly drafts?: ReadonlyMap<string, SplitDraft> | undefined;
}

export interface LayoutArea {
  /** 窗格区的 CSS 像素尺寸。 */
  readonly width: number;
  readonly height: number;
  /** 卡片间距（外圈留边与分隔线宽度）。 */
  readonly gap: number;
  readonly dpr: number;
  /** 窄屏：row 也竖排。 */
  readonly stackRows?: boolean | undefined;
}

export function layoutTab(input: TabLayoutInput, area: LayoutArea): TabGeometry {
  const panes = new Map<string, Rect>();
  const dividers: DividerGeometry[] = [];
  const snap = (value: number) => Math.round(value * area.dpr) / area.dpr;
  const { gap } = area;
  const inner = {
    x: gap,
    y: gap,
    width: Math.max(0, area.width - 2 * gap),
    height: Math.max(0, area.height - 2 * gap),
  };
  const expanded = input.expanded ? findNode(input.root, input.expanded) : undefined;

  function place(node: LayoutNode, x0: number, y0: number, x1: number, y1: number) {
    const children = node.children ?? [];
    if ((node.type !== "row" && node.type !== "column") || !children.length) {
      panes.set(node.id, rect(x0, y0, x1, y1));
      return;
    }
    const vertical = node.type === "column" || !!area.stackRows;
    const start = vertical ? y0 : x0;
    const length = Math.max(0, (vertical ? y1 : x1) - start);
    const weights = weightsOf(node, input.drafts?.get(node.id));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const free = Math.max(0, length - gap * (children.length - 1));
    // 每个子节点的起止（未取整）：按权重累加，避免取整误差沿着一组子节点累积。
    let used = 0;
    const edges = children.map((_, index) => {
      const from = start + used + gap * index;
      used += total > 0 ? (free * (weights[index] ?? 1)) / total : 0;
      return [snap(from), snap(start + used + gap * index)] as const;
    });
    children.forEach((child, index) => {
      const [from, to] = edges[index] ?? [start, start];
      if (vertical) place(child, x0, from, x1, to);
      else place(child, from, y0, to, y1);
      const next = edges[index + 1];
      if (!next) return;
      dividers.push({
        splitId: node.id,
        index,
        vertical,
        rect: vertical ? rect(x0, to, x1, next[0]) : rect(to, y0, next[0], y1),
        before: to - from,
        after: next[1] - next[0],
      });
    });
  }

  const x1 = snap(inner.x + inner.width);
  const y1 = snap(inner.y + inner.height);
  if (expanded) panes.set(expanded.id, rect(inner.x, inner.y, x1, y1));
  else place(input.root, inner.x, inner.y, x1, y1);
  return { panes, dividers };
}

function rect(x0: number, y0: number, x1: number, y1: number): Rect {
  return { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) };
}

/** 这一组的布局权重（没写按 1，同 CSS flex-grow 默认）。 */
export function storedWeights(node: LayoutNode): number[] {
  return (node.children ?? []).map((child) => {
    const weight = child.size?.weight;
    return typeof weight === "number" && weight > 0 ? weight : 1;
  });
}

function weightsOf(node: LayoutNode, draft: SplitDraft | undefined): readonly number[] {
  const stored = storedWeights(node);
  if (
    draft &&
    draft.weights.length === stored.length &&
    draft.base.length === stored.length &&
    draft.base.every((weight, index) => weight === stored[index])
  )
    return draft.weights;
  return stored;
}

function findNode(node: LayoutNode, id: string): LayoutNode | undefined {
  if (node.id === id) return node;
  for (const child of node.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return undefined;
}

/** 画面四周的留白（终端 host 的 p-2，左右、上下各 8px）。 */
const CONTENT_PADDING = 16;

/** 视口内尺寸（clientWidth / clientHeight）→ 行列（同 terminal-session-types 的 preferredGrid）。 */
export function paneGridFor(
  client: { readonly width: number; readonly height: number },
  cell: { readonly width: number; readonly height: number },
): { cols: number; rows: number } {
  return {
    cols: Math.max(2, Math.floor((client.width - CONTENT_PADDING) / cell.width)),
    rows: Math.max(2, Math.floor((client.height - CONTENT_PADDING) / cell.height)),
  };
}
