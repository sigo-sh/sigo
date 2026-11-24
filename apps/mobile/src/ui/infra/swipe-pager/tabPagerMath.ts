// SwipeTabs 里 pager 的几何——React-free 纯函数，与渲染解耦、可单测。

/**
 * 还没量到高度时给 pager 的兜底高，不能是 0：pager 高为 0 时整棵页子树都被量成 0，
 * 页高又只能由页实测高喂回来，这个环永远解不开。1pt 只用来启动首帧。
 */
const BOOTSTRAP_HEIGHT = 1;

/** 分数 tab 位 → 裁剪窗高度：相邻两页实测高之间线性插值。`0` 视作还没量到。 */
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

/** pager 盒高：所有量到的页里最高的那个（整段横滑期间恒定，避免打断原生拖拽）。 */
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
