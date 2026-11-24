// AreaCurve 几何换算 — React-free 纯函数，与 SVG 渲染解耦、可单测。
// 坐标都是布局 px；y 轴反转（值越高 → y 越小，画在上方）。

export interface CurvePoint {
  readonly x: number;
  readonly y: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * 数值序列 → 归一化布局坐标点集。
 * - 空序列 → `[]`（调用方不渲染）。
 * - 单点 → 复制成两点画一条贯穿全宽的平线。
 * - 全等值（range=0）→ 垂直居中平线。
 * @param pad 上下内边距（px），避免曲线贴边；默认 2。
 */
export function areaCurvePoints(
  values: readonly number[],
  width: number,
  height: number,
  pad = 2,
): readonly CurvePoint[] {
  if (values.length === 0 || width <= 0 || height <= 0) return [];
  const first = values[0] ?? 0;
  const vals = values.length === 1 ? [first, first] : values;
  const n = vals.length;
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const range = max - min;
  const innerH = Math.max(0, height - 2 * pad);
  const xStep = width / (n - 1);
  return vals.map((v, i) => {
    const x = i * xStep;
    const y = range === 0 ? height / 2 : pad + (1 - (v - min) / range) * innerH;
    return { x: round2(x), y: round2(y) };
  });
}

/** 点集 → SVG `<Polyline points>` 字符串（`"x,y x,y …"`）。 */
export function pointsToPolyline(points: readonly CurvePoint[]): string {
  return points.map((p) => `${p.x},${p.y}`).join(" ");
}

/**
 * 点集 → SVG `<Path d>` 闭合区域路径（折线 + 落到底边封口，供渐变填充）。
 * 空点集 / 全等 y 点集 → 空串。
 */
export function pointsToAreaPath(points: readonly CurvePoint[], height: number): string {
  if (points.length === 0) return "";
  const first = points[0];
  if (first === undefined) return "";
  if (points.every((point) => point.y === first.y)) return "";
  const last = points[points.length - 1];
  if (last === undefined) return "";
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x},${p.y}`).join(" ");
  return `${line} L${last.x},${height} L${first.x},${height} Z`;
}
