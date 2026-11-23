// Outcome 详情页多结果阶梯图的几何（纯函数，可单测）。
//
// 判官 = 钉住的 canvas 稿 `mobile-outcome-detail.dc.html`：整幅阶梯折线（step-after）、终点圆点 +
// 右侧百分比胶囊；选中结果线粗 / 不透明，其余细 / 半透明。y 轴固定 0~100%（概率天然值域），
// 不按数据 min/max 拉伸；x 按时间线性铺满，不补点不插值。
//
// 右侧胶囊要给每个有数据的结果一块不重叠的位置：按终点 y 排序后做一次前向推开 + 后向夹取，
// 线挤在一起时胶囊也不会叠字。
import BigNumber from "bignumber.js";

import type { OutcomeProbabilityPoint } from "@sigla/outcome";
import { percentToRatio } from "@sigla/shared-kernel";

/** 图高（稿 174）。 */
export const OUTCOME_DETAIL_CHART_HEIGHT = 174;
/** 右侧胶囊高（稿 22）。 */
export const OUTCOME_DETAIL_CHART_LABEL_HEIGHT = 22;
/** 胶囊之间的最小间隙。 */
const LABEL_GAP = 4;
/** 右侧留给胶囊的横向空间（胶囊 + 与线终点的缝）。 */
const RIGHT_LABEL_AREA = 56;
const PLOT_PAD = 8;
const GRID_PCTS: ReadonlyArray<number> = [25, 50, 75];

export interface OutcomeDetailChartSeriesInput {
  readonly coin: string;
  readonly label: string;
  /** 该结果在列表 / 浏览胶囊里的同一份颜色。 */
  readonly color: string;
  readonly selected: boolean;
  readonly points: ReadonlyArray<OutcomeProbabilityPoint>;
}

export interface OutcomeDetailChartSeriesGeometry {
  readonly coin: string;
  readonly label: string;
  readonly color: string;
  readonly selected: boolean;
  /** 阶梯路径；少于 2 点为空串（单点只画圆点）。 */
  readonly path: string;
  /** 终点（或单点）的像素坐标；无数据时 null。 */
  readonly endPoint: { readonly x: number; readonly y: number } | null;
  /** 终点概率（0~1）；无数据时 undefined。 */
  readonly value: BigNumber | undefined;
  /** 右侧胶囊的 top（已做防重叠；无数据时不参与布局）。 */
  readonly labelTop: number;
}

export interface OutcomeDetailChartGeometry {
  /** 折线实际绘制的宽度（扣掉右侧胶囊区）。 */
  readonly plotWidth: number;
  readonly series: ReadonlyArray<OutcomeDetailChartSeriesGeometry>;
  /** 25 / 50 / 75% 网格线的 y。 */
  readonly grid: ReadonlyArray<{ readonly pct: number; readonly y: string }>;
}

function probabilityY(probability: BigNumber, height: number): string {
  const clamped = BigNumber.min(1, BigNumber.max(0, probability));
  const inner = Math.max(0, height - PLOT_PAD * 2);
  // SVG 像素坐标（几何值），不是金额展示。
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- SVG 像素坐标，非金额
  return new BigNumber(1).minus(clamped).times(inner).plus(PLOT_PAD).toFixed(1);
}

function labelTops(
  endValues: ReadonlyArray<{ readonly index: number; readonly y: number }>,
): Map<number, number> {
  const tops = new Map<number, number>();
  const order = [...endValues].sort((a, b) => a.y - b.y);
  const step = OUTCOME_DETAIL_CHART_LABEL_HEIGHT + LABEL_GAP;
  let previous = Number.NEGATIVE_INFINITY;
  for (const entry of order) {
    const top = Math.max(entry.y - OUTCOME_DETAIL_CHART_LABEL_HEIGHT / 2, previous + step);
    tops.set(entry.index, top);
    previous = top;
  }
  // 越过底部 → 从下往上回推，最后整体上移（保持间距、不裁掉第一个）。
  const last = order[order.length - 1];
  if (last !== undefined) {
    const maxTop = OUTCOME_DETAIL_CHART_HEIGHT - OUTCOME_DETAIL_CHART_LABEL_HEIGHT;
    let limit = maxTop;
    for (let cursor = order.length - 1; cursor >= 0; cursor--) {
      const entry = order[cursor];
      if (entry === undefined) continue;
      const current = tops.get(entry.index) ?? 0;
      const top = Math.min(current, limit);
      tops.set(entry.index, top);
      limit = top - step;
    }
    const first = order[0];
    const firstTop = first === undefined ? 0 : (tops.get(first.index) ?? 0);
    if (firstTop < 0) {
      const shift = -firstTop;
      for (const entry of order) tops.set(entry.index, (tops.get(entry.index) ?? 0) + shift);
    }
  }
  return tops;
}

/** 多结果概率历史 → 阶梯路径 + 终点 + 右侧胶囊位置。 */
export function buildOutcomeDetailChartGeometry(
  series: ReadonlyArray<OutcomeDetailChartSeriesInput>,
  width: number,
  height = OUTCOME_DETAIL_CHART_HEIGHT,
): OutcomeDetailChartGeometry {
  const plotWidth = Math.max(0, width - RIGHT_LABEL_AREA);
  const grid = GRID_PCTS.map((pct) => ({
    pct,
    y: probabilityY(percentToRatio(pct), height),
  }));
  if (plotWidth <= 0 || height <= 0) return { plotWidth, series: [], grid };

  const rows = series.map((line) => {
    const points = line.points;
    const minT = points[0]?.t ?? 0;
    const maxT = points[points.length - 1]?.t ?? minT;
    const span = maxT - minT;
    const coords = points.map((point) => {
      // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- SVG 像素坐标，非金额
      const x = (
        points.length === 1 || span === 0 ? plotWidth / 2 : ((point.t - minT) / span) * plotWidth
      ).toFixed(1);
      return { x, y: probabilityY(point.probability, height) };
    });
    const first = coords[0];
    let path = "";
    if (coords.length >= 2 && first !== undefined) {
      path = `M${first.x},${first.y}`;
      for (const point of coords.slice(1)) path += `H${point.x}V${point.y}`;
    }
    const last = coords[coords.length - 1];
    const lastPoint = points[points.length - 1];
    return {
      ...line,
      path,
      endPoint:
        last === undefined ? null : { x: Number.parseFloat(last.x), y: Number.parseFloat(last.y) },
      value: lastPoint?.probability,
    };
  });
  const tops = labelTops(
    rows.flatMap((row, index) => (row.endPoint === null ? [] : [{ index, y: row.endPoint.y }])),
  );
  return {
    plotWidth,
    grid,
    series: rows.map((row, index) => ({ ...row, labelTop: tops.get(index) ?? 0 })),
  };
}
