// LineTabs 指示条 / 自动滚选几何（SIGLA-601）—— React-free 纯函数，与渲染解耦、可单测。
// 坐标都是布局 px（非金融值，不涉 BigNumber）：x 以滚动内容左缘为原点，offset 为 ScrollView 已滚距离。

/** 单个 trigger 在内容坐标系里的横向几何（onLayout 量得）。 */
export interface LineTabMetrics {
  readonly x: number;
  readonly width: number;
}

/** 选中项滚进视口时两侧留的余量（px）——让相邻 tab 露头，提示还有内容。 */
export const REVEAL_PADDING = 16;

/**
 * 布局表 → 选中项的指示条几何。
 * 该项还没量到（首帧 / options 刚换）或量到零宽时返回 null，调用方据此按兵不动，别把指示条甩到 x=0。
 */
export function indicatorMetrics(
  layouts: Readonly<Record<string, LineTabMetrics>>,
  value: string,
): LineTabMetrics | null {
  const measured = layouts[value];
  if (measured === undefined || measured.width <= 0) return null;
  return measured;
}

/**
 * 布局表 → 按渲染顺序排好的测量副本，没量到的位置留 `null`。
 *
 * 留空位而不是过滤掉：指示条是按**分数 tab 位**（pager 的 `page + offset`）取相邻两项插值的，
 * 压缩掉缺测量的项会让后面所有项的下标整体前移，插出来的位置对不上任何一个 tab。
 */
export function orderedMetrics(
  layouts: Readonly<Record<string, LineTabMetrics>>,
  optionKeys: readonly string[],
): readonly (LineTabMetrics | null)[] {
  return optionKeys.map((key) => indicatorMetrics(layouts, key));
}

/** 两份排好序的测量是否等价——写 UI 线程副本前的 bailout 比对（shared value 进不了 deps 数组）。 */
export function sameOrderedMetrics(
  a: readonly (LineTabMetrics | null)[],
  b: readonly (LineTabMetrics | null)[],
): boolean {
  if (a.length !== b.length) return false;
  return a.every((left, index) => {
    const right = b[index];
    if (left === null || left === undefined) return right === null || right === undefined;
    if (right === null || right === undefined) return false;
    return left.x === right.x && left.width === right.width;
  });
}

/**
 * 分数 tab 位（pager 的 `page + offset`）→ 指示条几何：在相邻两项之间线性插值，横滑到一半时
 * 指示条就停在两个 tab 中间。**点击切换走的也是这条路**——点击经 `setPage` 交给 pager 播动画，
 * 位移只有这一套（见 SIGLA-604）。
 *
 * 越界钳到端项；相邻项缺测量时退回另一项；两项都没量到返回 null，调用方据此先藏着指示条。
 */
export function indicatorAtPosition(
  metrics: readonly (LineTabMetrics | null)[],
  position: number,
): LineTabMetrics | null {
  "worklet";
  const count = metrics.length;
  if (count === 0) return null;
  const clamped = Math.min(Math.max(position, 0), count - 1);
  const lowIndex = Math.floor(clamped);
  const low = metrics[lowIndex] ?? null;
  const high = metrics[Math.ceil(clamped)] ?? null;
  if (low === null) return high;
  if (high === null) return low;
  const ratio = clamped - lowIndex;
  return {
    x: low.x + (high.x - low.x) * ratio,
    width: low.width + (high.width - low.width) * ratio,
  };
}

/**
 * 当前这批 option 覆盖到的内容右缘（= 最靠右 trigger 的右边界）；一个都没量到则 0。
 *
 * 只认 `optionKeys` 里的键：options 换过之后布局表里会留下已消失 option 的旧测量，
 * 连它们一起取最大值会把内容右缘算得比实际长，`scrollOffsetToReveal` 的钳位随之失真。
 */
export function contentExtent(
  layouts: Readonly<Record<string, LineTabMetrics>>,
  optionKeys: readonly string[],
): number {
  let extent = 0;
  for (const key of optionKeys) {
    const measured = layouts[key];
    if (measured === undefined) continue;
    const right = measured.x + measured.width;
    if (right > extent) extent = right;
  }
  return extent;
}

/** 一次滚动决策所需的视口态（三个同源的 px 量，成组传避免位置传参串位）。 */
export interface LineTabsViewport {
  /** 可视宽度（ScrollView 自身的宽）。 */
  readonly viewportWidth: number;
  /** 内容总宽（见 `contentExtent`）。 */
  readonly contentWidth: number;
  /** 当前已滚距离。 */
  readonly offset: number;
}

/**
 * 选中项不完整可见时的目标 scroll offset；已完整可见（或算出来还是当前位置）返回 null = 不滚。
 *
 * 「完整可见」按两侧各留 `REVEAL_PADDING` 判定，故贴边的项也会被带进来一点。
 * 左出界优先于右出界：项比视口还宽时贴左缘，保证标签起始处可读。
 */
export function scrollOffsetToReveal(
  item: LineTabMetrics,
  { viewportWidth, contentWidth, offset }: LineTabsViewport,
): number | null {
  if (viewportWidth <= 0) return null; // 视口还没量好

  const left = item.x - REVEAL_PADDING;
  const right = item.x + item.width + REVEAL_PADDING;
  let target: number;
  if (left < offset) target = left;
  // 项比视口还宽时右对齐会把标签起始处挤出屏外，故右对齐结果再与左对齐取靠前者。
  else if (right > offset + viewportWidth) target = Math.min(right - viewportWidth, left);
  else return null;

  const maxOffset = Math.max(0, contentWidth - viewportWidth);
  const clamped = Math.min(Math.max(target, 0), maxOffset);
  return clamped === offset ? null : clamped;
}
