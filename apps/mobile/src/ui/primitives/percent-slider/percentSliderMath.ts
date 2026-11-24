// PercentSlider 交互数学 —— React-free 纯函数，与组件渲染解耦、可单测。
// 坐标都是布局 px（非业务值，不涉 BigNumber）。

/** 预设档位（0/25/50/75/Max）。 */
export const PERCENT_NOTCHES = [0, 25, 50, 75, 100] as const;

/**
 * 严格越界守卫：把值钳进 [0,100]。
 *
 * 关键不变量：当 value ∈ [0,100] 时返回完全相同的数（=== 全等）；只有严格越界（<0 或 >100）才返回新值。
 *
 * 🔴 必须声明在 `positionToPercent` 之前：worklet 不提升，引用者排在被引用者前面会快照到 undefined。
 */
export function clampPercent(value: number): number {
  "worklet";
  if (value < 0) return 0;
  if (value > 100) return 100;
  return value;
}

/**
 * 手势横坐标 → 百分比 [0,100]（整数）。gestureX 为相对轨道左缘的 x。
 * @param gestureX 相对轨道左缘的横坐标（px）
 * @param trackWidth 轨道像素宽
 */
export function positionToPercent(
  gestureX: number,
  trackWidth: number,
): number {
  "worklet";
  if (trackWidth <= 0) return 0; // 防除零 NaN（布局未量好时）
  return clampPercent(Math.round((gestureX / trackWidth) * 100));
}

/**
 * 吸附到最近档位（阈值内）。距离最近档位 ≤ threshold 时吸附，否则保留原值。
 *
 * 🔴 `notches` 的默认值只能在函数体内取，不能写成参数默认值：worklet 的闭包解构放在函数体首行，
 * 参数默认值在参数作用域求值、早于函数体。
 */
export function snapToNotch(
  percent: number,
  notches?: readonly number[],
  threshold = 6,
): number {
  "worklet";
  const notchList = notches ?? PERCENT_NOTCHES;
  let nearest = percent;
  let best = Infinity;
  for (const n of notchList) {
    const dist = Math.abs(n - percent);
    if (dist < best) {
      best = dist;
      nearest = n;
    }
  }
  return best <= threshold ? nearest : percent;
}

/**
 * 判定百分比是否落在某档位的触觉带内（|percent - notch| ≤ 6）。
 * 拖拽不吸附，这是「跨档」去重的唯一判据：本帧落入的带与上一帧不同。
 */
export function notchInBand(
  percent: number,
  notches?: readonly number[],
): number | null {
  "worklet";
  const notchList = notches ?? PERCENT_NOTCHES;
  let nearest: number | null = null;
  let best = Infinity;
  for (const n of notchList) {
    const dist = Math.abs(n - percent);
    if (dist < best) {
      best = dist;
      nearest = n;
    }
  }
  return best <= 6 ? nearest : null;
}
