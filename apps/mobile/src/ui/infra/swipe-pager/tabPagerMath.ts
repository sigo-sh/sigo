// SwipeTabs / SwipePager 的 pager 几何 — React-free 纯函数，可单测。
// 都是布局 px：pager 不会被内容撑开，高度得由外面按分数 tab 位给。

/**
 * 还没量到高度时给 pager 的兜底高，不能是 0：0 高的 pager 会把页子树全量成 0，
 * 页高只能由页实测高喂回来 ⇒ 从 0 起步的环永远解不开。
 */
const BOOTSTRAP_HEIGHT = 1;

/**
 * 分数 tab 位 → 裁剪窗该有的高度：相邻两页实测高之间线性插值。
 * `0` 视作还没量到——退回另一页的高度；两页都没量到给 BOOTSTRAP_HEIGHT。
 */
export function pageHeightAtPosition(heights: readonly number[], position: number): number {
  "worklet";
  const count = heights.length;
  if (count === 0) return BOOTSTRAP_HEIGHT;
  const clamped = Math.min(Math.max(position, 0), count - 1);
  const lowIndex = Math.floor(clamped);
  const low = heights[lowIndex] ?? 0;
  const high = heights[Math.ceil(clamped)] ?? 0;
  if (low <= 0) return Math.max(high, BOOTSTRAP_HEIGHT);
  if (high <= 0) return Math.max(low, BOOTSTRAP_HEIGHT);
  return low + (high - low) * (clamped - lowIndex);
}

/**
 * pager 自己这只盒子该有多高：所有量到的页里最高的那个。
 * 与插值高分工：插值高给外层裁剪窗（每帧变），本函数给 pager 盒（横滑期间恒定）。
 */
export function pagerBoxHeight(heights: readonly number[]): number {
  let tallest = BOOTSTRAP_HEIGHT;
  for (const height of heights) {
    if (height > tallest) tallest = height;
  }
  return tallest;
}

/** 该页此刻要不要挂内容：选中页左右各一页 = 一次横滑最多能露出来的范围。 */
export function isPageMounted(index: number, selectedIndex: number): boolean {
  return Math.abs(index - selectedIndex) <= 1;
}
