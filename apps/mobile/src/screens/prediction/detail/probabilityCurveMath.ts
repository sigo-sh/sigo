import BigNumber from "bignumber.js";

// 概率折线的几何换算（SIGLA-544）—— React-free 纯函数，与 SVG 渲染解耦、可单测。
//
// 为什么不复用 `src/ui/primitives/area-curve/areaCurveMath`：那份按**每条序列各自的 min/max** 归一化（单条权益曲线正确），
// 而概率图的多条线必须共用**同一套域**——时间轴共用 `[t0,t1]`、纵轴共用 `[0, axisMax]`，否则两条线
// 会各自铺满全高，读起来像是永远缠在一起。两个域都由内核给（`probabilityTimeExtent` /
// `probabilityAxisMax`），本文件只做「域 → 布局 px」这一步。
//
// 坐标是布局 px（非金融值，不涉 BigNumber）；y 轴反转（概率越高 → y 越小，画在上方）。

export interface CurvePoint {
  readonly x: number;
  readonly y: number;
}

/** 数据点：时间（unix 秒）+ 概率 ∈ 0..1（域层已算好，此处只做几何）。 */
export interface ProbabilityPoint {
  readonly t: number;
  readonly probability: number;
}

export interface ProbabilityPlotBox {
  /** 绘图区宽（已扣掉右侧刻度栏）。 */
  readonly width: number;
  /** 绘图区高（已扣掉上下留白）。 */
  readonly height: number;
  /** 顶部留白（线的圆头笔帽不被裁）。 */
  readonly padTop: number;
}

function round2(n: number): number {
  return new BigNumber(n).decimalPlaces(2).toNumber();
}

/**
 * 概率 → y 像素（`axisMax` 是纵轴上界，域层按线数给 1 或自适应 nice 档）。
 * `axisMax <= 0` 是退化输入（无点）→ 一律压到底边，调用方本就不会画。
 */
export function probabilityToY(
  probability: number,
  axisMax: number,
  box: ProbabilityPlotBox,
): number {
  if (axisMax <= 0) return round2(box.padTop + box.height);
  const ratio = Math.max(0, Math.min(1, probability / axisMax));
  return round2(box.padTop + (1 - ratio) * box.height);
}

/**
 * 时间 → x 像素。**时间跨度为 0**（只有一个采样点、或全部点同一秒）时恒返绘图区右端：
 * 单点画在最右 = 「这是此刻的读数」，比画在最左（读成「很久以前」）诚实。
 */
function timeToX(t: number, extent: readonly [number, number], width: number): number {
  const [from, to] = extent;
  const span = to - from;
  if (span <= 0) return round2(width);
  return round2(((t - from) / span) * width);
}

/**
 * 一条序列 → 折线点集（共用时间域与纵轴上界）。空点集 → `[]`（调用方省略该线，不画空线）。
 */
export function probabilityCurvePoints(
  points: readonly ProbabilityPoint[],
  timeExtent: readonly [number, number],
  axisMax: number,
  box: ProbabilityPlotBox,
): readonly CurvePoint[] {
  if (points.length === 0 || box.width <= 0 || box.height <= 0) return [];
  return points.map((point) => ({
    x: timeToX(point.t, timeExtent, box.width),
    y: probabilityToY(point.probability, axisMax, box),
  }));
}

/** 点集 → SVG `<Path d>` 折线（空点集 → 空串）。 */
export function pointsToLinePath(points: readonly CurvePoint[]): string {
  if (points.length === 0) return "";
  return points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x},${p.y}`).join(" ");
}

/** 点集 → 闭合区域路径（折线 + 落到基线封口，供单线的渐变填充）。空点集 → 空串。 */
export function pointsToAreaPath(points: readonly CurvePoint[], baselineY: number): string {
  if (points.length === 0) return "";
  const first = points[0];
  const last = points[points.length - 1];
  return `${pointsToLinePath(points)} L${last.x},${baselineY} L${first.x},${baselineY} Z`;
}
