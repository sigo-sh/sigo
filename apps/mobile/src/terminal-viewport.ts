import type { TerminalGrid } from "@sigo/terminals/contract";

export interface CellMetrics {
  cellWidth: number;
  cellHeight: number;
  /** 一个物理像素对应的点数（1 / 屏幕缩放）。 */
  pixel: number;
}

export function viewportSize(grid: TerminalGrid, metrics: CellMetrics) {
  // 额外留半个格子的余量：RN 吸附物理像素、float32 存储和原生向下截断都可能吃掉
  // 不足一个像素的尾数（半个像素的余量曾让 55×35 被算成 34 行），半格之内又不会多出一行。
  const width = (grid.cols + 0.5) * metrics.cellWidth;
  const height = (grid.rows + 0.5) * metrics.cellHeight;
  if (
    width / metrics.pixel > 8192 ||
    height / metrics.pixel > 8192 ||
    (width * height) / (metrics.pixel * metrics.pixel) > 40_000_000
  ) {
    throw new Error("Terminal size exceeds device rendering limits.");
  }
  return { width, height };
}
