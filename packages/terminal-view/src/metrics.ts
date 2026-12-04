import type { CellMetrics } from "./pointer/paint.ts";

/**
 * 量格子（CSS 像素）：外部渲染器的格子度量来源（SIGO-187）。算法与现有 CanvasRenderer 的 measureFont 相同
 * （量 "M" 的宽、上下伸，行高 = 上伸 + 下伸取整再加 2，基线 = 上伸取整再加 1），两条路径的网格、指针换算、
 * 输入框位置逐像素一致；换字体栈度量（如 Ghostty 的行高）另议。
 */
export function measureCell(fontFamily: string, fontSize: number): CellMetrics {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) throw new Error("Could not get 2D canvas context to measure cell");
  context.font = `${fontSize}px ${fontFamily}`;
  const probe = context.measureText("M");
  const ascent = probe.actualBoundingBoxAscent || fontSize * 0.8;
  const descent = probe.actualBoundingBoxDescent || fontSize * 0.2;
  return {
    width: Math.ceil(probe.width),
    height: Math.ceil(ascent + descent) + 2,
    baseline: Math.ceil(ascent) + 1,
  };
}
