// 分隔线拖动的权重换算：窗格按 flex 权重分一组子节点的空间，拖动只改分隔线两侧那一对，
// 两者权重之和不变，组里其它子节点不受影响。没写权重的子节点按 1 计（与 CSS 的 flex-grow 默认一致）。

/** 拖动后窗格至少留这么多像素；整组放不下时退到两侧各一半。 */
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
}

/** 指针沿主轴移动 delta 像素后的整组权重。 */
export function dragWeights(start: DragStart, delta: number): number[] {
  const { index, weights, before, after } = start;
  const first = weights[index];
  const second = weights[index + 1];
  const pixels = before + after;
  if (first === undefined || second === undefined || pixels <= 0) return [...weights];
  const min = Math.min(MIN_PANE_PIXELS, pixels / 2);
  const size = Math.min(Math.max(before + delta, min), pixels - min);
  const pair = first + second;
  const nextFirst = round((pair * size) / pixels);
  const nextSecond = round(pair - nextFirst);
  if (nextFirst <= 0 || nextSecond <= 0) return [...weights];
  return weights.map((weight, position) =>
    position === index ? nextFirst : position === index + 1 ? nextSecond : weight,
  );
}

/** 分隔线左（上）侧占这一对的百分比，给读屏的 aria-valuenow。 */
export function pairPercent(weights: readonly number[], index: number): number {
  const first = weights[index] ?? 1;
  const second = weights[index + 1] ?? 1;
  return Math.round((first / (first + second)) * 100);
}
