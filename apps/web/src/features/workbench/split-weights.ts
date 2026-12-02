import { MAX_SPLIT_WEIGHT } from "@sigo/layout/contract";

// 分隔线拖动的权重换算：窗格按 flex 权重分一组子节点的空间，拖动只改分隔线两侧那一对，
// 两者权重之和不变，组里其它子节点不受影响。没写权重的子节点按 1 计（与 CSS 的 flex-grow 默认一致）。

/** 拖动后窗格至少留这么多像素；字格和窗格标题需要更多空间时取实测下限。 */
export const MIN_PANE_PIXELS = 96;

/** 权重保留四位小数，避免把浮点噪声写进布局文档。 */
function round(weight: number) {
  return Math.round(weight * 10_000) / 10_000;
}

export interface DragStart {
  /** 分隔线左（上）侧子节点的序号，右（下）侧是 index + 1。 */
  index: number;
  /** 起拖时整组的权重。 */
  weights: readonly number[];
  /** 起拖时分隔线两侧子节点的实际像素尺寸。 */
  before: number;
  after: number;
  minBefore?: number;
  minAfter?: number;
}

/** 指针沿主轴移动 delta 像素后的整组权重。 */
export function dragWeights(start: DragStart, delta: number): number[] {
  const { index, weights: stored, before, after } = start;
  const originalFirst = stored[index];
  const originalSecond = stored[index + 1];
  const pixels = before + after;
  if (originalFirst === undefined || originalSecond === undefined || pixels <= 0 || delta === 0)
    return [...stored];
  const { minBefore = MIN_PANE_PIXELS, minAfter = MIN_PANE_PIXELS } = start;
  if (pixels <= minBefore + minAfter) return [...stored];
  const size = Math.min(Math.max(before + delta, minBefore), pixels - minAfter);
  if (size === before) return [...stored];
  const share = size / pixels;
  // 先在无量纲比例中找调整后的最大权重，避免两项极大权重相加溢出。
  const largest = stored.reduce((max, weight) => Math.max(max, weight), 0);
  const untouched = stored.reduce(
    (max, weight, position) =>
      position === index || position === index + 1 ? max : Math.max(max, weight),
    0,
  );
  const pairPeak =
    (originalFirst / largest + originalSecond / largest) * Math.max(share, 1 - share);
  const scale = Math.max(1, (largest / MAX_SPLIT_WEIGHT) * pairPeak, untouched / MAX_SPLIT_WEIGHT);
  // 除法在上限邻近可能向上舍入，必要时让整组再缩小一个浮点间距。
  const divisor = untouched / scale > MAX_SPLIT_WEIGHT ? scale * (1 + Number.EPSILON) : scale;
  const pair = originalFirst / divisor + originalSecond / divisor;
  const first = pair * share;
  const rounded = round(first);
  const remainder = round(pair - rounded);
  const keepRounded = rounded > 0 && remainder > 0;
  return stored.map((weight, position) => {
    if (position === index) return keepRounded ? rounded : first || Number.MIN_VALUE;
    if (position === index + 1)
      return keepRounded ? remainder : pair * (1 - share) || Number.MIN_VALUE;
    // 只对下溢的项保留最小正值，其余各项沿用整组的同一缩放因子。
    return weight / divisor || Number.MIN_VALUE;
  });
}

/** 分隔线左（上）侧占这一对的百分比，给读屏的 aria-valuenow。 */
export function pairPercent(weights: readonly number[], index: number): number {
  const first = weights[index] ?? 1;
  const second = weights[index + 1] ?? 1;
  const max = Math.max(first, second);
  return Math.round((first / max / (first / max + second / max)) * 100);
}
