// PercentSlider 交互数学（mobile-ui-kit issue 04）—— React-free 纯函数，与组件渲染解耦、可单测。
// 组件只接线手势/渲染，几何换算全在此。坐标都是布局 px（非金融值，不涉 BigNumber）。

/** 预设档位（0/25/50/75/Max）。 */
export const PERCENT_NOTCHES = [0, 25, 50, 75, 100] as const;

/**
 * 严格越界守卫：把值钳进 [0,100]。
 *
 * 关键不变量：当 value ∈ [0,100] 时返回**完全相同**的数（=== 全等）；只有**严格**越界（<0 或 >100）才返回新值。
 * 组件渲染期据此可安全地仅取 clamp 后的显示值而不 setState（避免渲染期同值 setState 死循环，见 memory
 * 「渲染期 setState 无同值 bailout」）。
 *
 * 🔴 **必须声明在 `positionToPercent` 之前**（SIGLA-678）：worklet **不提升**（官方明写
 * "Worklets aren't hoisted. This means that you can't use worklets before they are defined"，
 * <https://docs.swmansion.com/react-native-worklets/docs/worklets-babel-plugin/about/>）。babel 插件把
 * 带 `"worklet"` 的**函数声明**改写成源序立即求值的 `var f = factory({…捕获值})`，捕获是**按值快照**——
 * 引用者若排在被引用者前面，快照到的是 var 提升出的 `undefined`，UI worklet 里就是
 * `undefined is not a function`（JS 线程同样中招，vitest 不跑该插件故测不出）。
 */
export function clampPercent(value: number): number {
  "worklet";
  if (value < 0) return 0;
  if (value > 100) return 100;
  return value;
}

/**
 * 手势横坐标 → 百分比 [0,100]（整数）。gestureX 为相对轨道左缘的 x（轨道原点 = 0）。
 * @param gestureX  相对轨道左缘的横坐标（px）
 * @param trackWidth 轨道像素宽
 */
export function positionToPercent(gestureX: number, trackWidth: number): number {
  "worklet";
  if (trackWidth <= 0) return 0; // 防除零 NaN（布局未量好时）
  return clampPercent(Math.round((gestureX / trackWidth) * 100));
}

/**
 * 吸附到最近档位（阈值内）。距离最近档位 ≤ threshold 时吸附，否则保留原值。
 *
 * 🔴 `notches` 的默认值只能在**函数体内**取，不能写成参数默认值 `= PERCENT_NOTCHES`（SIGLA-678）：
 * worklet 的闭包解构（`const { PERCENT_NOTCHES } = this.__closure`）由插件放在函数体首行，而参数默认值
 * 在**参数作用域**求值，早于函数体 ⇒ UI 线程抛 `Property 'PERCENT_NOTCHES' doesn't exist`。上游修法
 * <https://github.com/software-mansion/react-native-reanimated/pull/10509> 截至 worklets 0.10.1 仍是
 * open PR，无版本可升。`threshold = 6` 是字面量、不读闭包，可以留在参数位。
 */
export function snapToNotch(percent: number, notches?: readonly number[], threshold = 6): number {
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
 * 判定百分比是否落在某档位的触觉带内（|percent - notch| ≤ 6，阈值沿用 `snapToNotch` 的默认吸附带，
 * 不单独开参数调），落在带内返回该档，否则 null。
 *
 * 拖拽本身已不再吸附（数值保留连续值，只有 tap 精确跳档仍走 `snapToNotch`），这是「跨档触觉」的
 * **唯一**去重判据：`onUpdate` 是 UI 线程 worklet，每帧都跑，「跨了一档」= 本帧落入的带与上一帧
 * 记住的带不同，而不是「本帧的百分比变了」——后者每帧都成立，接上触觉就是震动器。
 *
 * `notches` 的默认值同 `snapToNotch`，只能在体内取（SIGLA-678）。
 */
export function notchInBand(percent: number, notches?: readonly number[]): number | null {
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
