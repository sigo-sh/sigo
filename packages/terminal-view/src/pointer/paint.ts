// 指针层要的画面接口（SIGO-187）：格子度量，以及把选区、悬停链接交给画面。现有 CanvasRenderer 读这两样自己画；
// 外部渲染器（Worker 里的 Rust 渲染器）由视图把同样的状态整理成交互图层推过去，这两个方法什么也不做。
import type { SelectionRenderTarget } from "./selection.ts";

/** 悬停链接的范围（视口格坐标，列为闭区间）。 */
export interface HoveredLinkRange {
  readonly startX: number;
  readonly startY: number;
  readonly endX: number;
  readonly endY: number;
}

export interface CellMetrics {
  readonly width: number;
  readonly height: number;
  readonly baseline: number;
}

export interface PointerPaint {
  getMetrics(): CellMetrics;
  setHoveredLinkRange(range: HoveredLinkRange | null): void;
  setSelection(target: SelectionRenderTarget): void;
}

/** 选区与链接由外部渲染器按交互图层画，指针层只要量格子；这两个方法什么也不做。 */
export function metricsOnlyPaint(cell: () => CellMetrics): PointerPaint {
  return {
    getMetrics: cell,
    setHoveredLinkRange: () => {},
    setSelection: () => {},
  };
}
