// SwipeTabs 里 pager 的几何（SIGLA-604）—— React-free 纯函数，与渲染解耦、可单测。
// 都是布局 px（非金融值，不涉 BigNumber）：pager 不会被内容撑开，高度得由外面按分数 tab 位给。

/**
 * 还没量到高度时给 pager 的兜底高，**不能是 0**（SIGLA-676）。
 *
 * `react-native-pager-view@8.0.2` 把每一页（连同页自己的根节点）都改写成 `StyleSheet.absoluteFill`
 * （[`src/utils.ios.tsx`](https://github.com/callstack/react-native-pager-view/blob/v8.0.2/src/utils.ios.tsx)
 * 的 `childrenWithOverriddenStyle`；README 也明写页内 "flex:1 does not work for child views"，
 * 见 [issues#186](https://github.com/callstack/react-native-pager-view/issues/186#issuecomment-675320732)），
 * 页高恒等于 pager 高。而 pager 高一旦是 0，整棵页子树就跟着被量成 0——实测连写死
 * `height: 200` 的子节点都报 `height: 0`（iPhone 17 / RN 0.86.3 新架构）。
 * 页高又只能由页实测高喂回来 ⇒ 从 0 起步这个环永远解不开：页身空白、pager 高与指示条全冻。
 *
 * 1pt 只用来把环启动起来：首帧量到真高后立刻被真高盖掉，不会被看见。
 */
const BOOTSTRAP_HEIGHT = 1;

/**
 * 分数 tab 位 → 裁剪窗该有的高度：相邻两页实测高之间线性插值。
 *
 * 插值而不是「切完再换高度」：两页高度不同时，横滑中途高的那页会被按矮页的高度裁掉一截。
 *
 * `0` 视作还没量到——退回另一页的高度；两页都没量到给 `BOOTSTRAP_HEIGHT`（首帧，内容还没铺开）。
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
 * pager 自己这只盒子该有多高：**所有量到的页里最高的那个**。
 *
 * 它与上面那条插值高是两个不同的量，分工见 `SwipeTabs`：插值高给**外层裁剪窗**（每帧变，负责跟手
 * 的高度过渡），本函数给**pager 盒**（整段横滑期间恒定）。分开是硬性的——pager 的 frame 一变，
 * 它 iOS 侧那只 SwiftUI `TabView` 托的 `UICollectionView` 就会被重新布局，正在进行的拖拽当场被
 * 掐掉，横滑永远走不完一页（SIGLA-686）。取最大值是因为盒子必须装得下任一页，多出来的部分由
 * 裁剪窗挡住，看不见。
 *
 * `0` 视作还没量到；一页都没量到时同样给 `BOOTSTRAP_HEIGHT` 而不是 0，理由同上。
 */
export function pagerBoxHeight(heights: readonly number[]): number {
  let tallest = BOOTSTRAP_HEIGHT;
  for (const height of heights) {
    if (height > tallest) tallest = height;
  }
  return tallest;
}

/**
 * 该页此刻要不要挂内容。
 *
 * 选中页左右各一页 = 一次横滑最多能露出来的范围；范围外只留空占位，不挂内容——三 tab 的
 * Chart 底栏里，停在 Book 时 Funding 那页的订阅就不必起（pager 自己没有懒加载，iOS 上给几个
 * child 就挂几个）。窗口内的页始终在场，故滑到一半露出来的邻页不会是空的。
 */
export function isPageMounted(index: number, selectedIndex: number): boolean {
  return Math.abs(index - selectedIndex) <= 1;
}
