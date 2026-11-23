// 手势读数（scrub）的命中测试与 chip 避让（SIGLA-634）—— `"worklet"` 纯函数，UI 线程与 JS 线程
// 共用同一份规则（ADR-0120 决策 2 的范式：worklet 纯函数 + RNGH + SharedValue，零新增依赖）。
//
// 🔒 **只吃像素 x、只还索引**：谁是概率、谁是带符号的资金费率、零轴画在哪，本文件一概不认。
// 这是为 SIGLA-635（FundingRateChart 双系列 crosshair）留的复用面——那边的值是 signed、零轴由
// `Math.min(0,…)/Math.max(0,…)` 撑开的域算出（`fundingChartGeometry.ts:26-34`），而命中测试只沿 x 走，
// 与 y 语义正交；还回索引后，各调用方拿自己的点集/行数据去解释读数（funding 是 `rows[index]`，
// 概率图是该线的 `points[index]`），**两图不必共享任何值语义**。
//
// 点集须按 x 升序（两图的时间轴与索引轴都天然升序）；坐标全是布局 px（非金融值，不涉 BigNumber）。
//
// 落 `src/ui/` 与 `areaCurveMath` / `percentSliderMath` 同层：它跨屏被消费（prediction 概率图 +
// chart 资金费率图），不是某一屏专用——`screens/` 是「某域专用」那一档。

/** 命中不到（空点集）的哨兵索引。 */
export const NO_HIT = -1;

/** 命中测试只需要 x——概率折线的 `CurvePoint` 与 funding 几何的点集都结构兼容。 */
export interface ScrubPoint {
  readonly x: number;
}

/** 绘图区盒——`ProbabilityPlotBox` 结构兼容（命中只用得上宽）。 */
export interface ScrubPlotBox {
  readonly width: number;
}

/**
 * 距 `x` 最近的点索引（二分）。平手取**靠前**那个，与内核 `nearestPricePoint` 的平手规则同向。
 * 空点集 → `NO_HIT`；x 在点集范围外 → 端点（拖过头读端点，比「没有读数」诚实）。
 */
export function nearestPointIndexByX(points: readonly ScrubPoint[], x: number): number {
  "worklet";
  if (points.length === 0) return NO_HIT;
  let low = 0;
  let high = points.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const point = points[middle];
    if (point !== undefined && point.x < x) low = middle + 1;
    else high = middle;
  }
  const current = points[low];
  const previous = points[low - 1];
  if (current === undefined || previous === undefined) return low;
  return x - previous.x <= current.x - x ? low - 1 : low;
}

/**
 * 手势 x → 命中索引：先把 x 钳进绘图区，再二分。
 * 钳制放在命中之前而不是让调用方各自钳——手指滑出图外（含滑进右侧刻度栏）时读端点是同一条规则。
 */
export function hitTestPlotX(points: readonly ScrubPoint[], box: ScrubPlotBox, x: number): number {
  "worklet";
  const clamped = x < 0 ? 0 : x > box.width ? box.width : x;
  return nearestPointIndexByX(points, clamped);
}

/** chip 摞能占的纵向范围（绘图区上下边，已扣掉 chip 自身半高）。 */
export interface ScrubStackLimits {
  readonly top: number;
  readonly bottom: number;
}

/**
 * 读数 chip 的防重叠布局：按 y 升序逐个下压到至少相隔 `minGap` 像素，返回值**与入参同序**
 * （调用方按线索引取自己的那个 y）。多条腿概率贴得很近时（如三条腿都 <1%）chip 才读得出来。
 *
 * 压到底边外时**整摞上移**（保持相对间距），上移不越过顶边——一摞 chip 掉到图外压住底下的
 * 时间框档，比挡住一截曲线糟得多。
 */
export function stackReadoutY(
  ys: readonly number[],
  minGap: number,
  limits: ScrubStackLimits,
): readonly number[] {
  const order = ys.map((y, index) => ({ y, index })).sort((a, b) => a.y - b.y);
  const placed = [...ys];
  let previousY = Number.NEGATIVE_INFINITY;
  let topmost = Number.POSITIVE_INFINITY;
  for (const entry of order) {
    const placedY = Math.max(entry.y, previousY + minGap, limits.top);
    placed[entry.index] = placedY;
    previousY = placedY;
    if (placedY < topmost) topmost = placedY;
  }
  const overflow = previousY - limits.bottom;
  if (overflow <= 0) return placed;
  const shift = Math.min(overflow, Math.max(0, topmost - limits.top));
  return placed.map((y) => y - shift);
}

/**
 * 逐锚点索引做一遍 chip 避让，再把结果切回「按线」组织（入参与出参都是 `[线][锚点索引]`）。
 * 避让要把**同一索引上的全部线**放在一起看，故中间必须横切一次。
 */
export function stackReadoutYByAnchor(
  ysByLine: readonly (readonly number[])[],
  anchorCount: number,
  minGap: number,
  limits: ScrubStackLimits,
): readonly (readonly number[])[] {
  const byAnchor = Array.from({ length: anchorCount }, (_unused, index) =>
    stackReadoutY(
      ysByLine.map((ys) => ys[index] ?? 0),
      minGap,
      limits,
    ),
  );
  return ysByLine.map((_unused, lineIndex) => byAnchor.map((stacked) => stacked[lineIndex] ?? 0));
}

/**
 * 按命中索引取值（`NO_HIT` → `undefined`）。四个 scrub 视觉件在 worklet 里都要做这一步，
 * 抽出来免得「没命中」的判据在各处各写一遍。
 */
export function scrubValueAt<T>(items: readonly T[], hit: number): T | undefined {
  "worklet";
  return hit === NO_HIT ? undefined : items[hit];
}
