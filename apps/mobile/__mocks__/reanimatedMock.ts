/**
 * `react-native-reanimated` 的测试替身**工厂**（SIGLA-647）——消掉 9 个测试文件各手抄一份
 * `vi.mock("react-native-reanimated", …)` 的重复。ADR-0122 决策 2 点名的是其中 7 处，
 * `funding/` 两个 SVG 图表是 ADR 之后新增的，本票一并收了。
 *
 * 🔴 **与同目录另 4 份替身不同，本份不走 `vitest.config.ts` 的 alias 无条件装载**：reanimated 上
 * 装不了。9 处手抄里有四条语义**互斥**（下表），一份无条件替身会静默改掉全量测试文件的行为。
 * 正确接法是每个测试文件保留自己那句 `vi.mock`，在 factory 内部 `await import(…)` 本文件——
 * `vi.mock` 会被提升到文件顶，工厂外的顶层 import 在它执行时还不存在。
 *
 * ```ts
 * vi.mock("react-native-reanimated", async () =>
 *   (await import("../../__mocks__/reanimatedMock")).createReanimatedMock({ sharedValue: "writable" }),
 * );
 * ```
 *
 * ## 四条分档轴（抽取前逐份测绘的结果，不是「大概都一样」的合并）
 *
 * | 轴 | 档位 | 谁在用 |
 * | --- | --- | --- |
 * | `sharedValue` | `ephemeral`（每 render 新对象、`set` 空转） | TradeMarketTypeTabs / SpotChartSurface / ChartBottomTabs / MarketsScreen |
 * | | `writable`（跨 render 稳定且 `set` 真写） | PercentSlider / SwipeTabs / LineTabs——交互断言依赖 `set` 写得进去 |
 * | | `frozen`（跨 render 稳定但 `set` 空转） | FundingRateChart / ChartFundingTab |
 * | `animatedValues` | `descriptor`（返回 `{ read }` 描述符，用例自己求值） | 除 ChartFundingTab 外全部 |
 * | | `eager`（`read()` 立即求值） | ChartFundingTab——它断言的是求值后的 props |
 * | `animatedComponent` | `passthrough`（`(c) => c`） | SwipeTabs / SpotChartSurface / ChartBottomTabs；另 4 份原本**缺席**，见下 |
 * | | `rename`（`` `Animated${c}` ``） | FundingRateChart / ChartFundingTab——两个 SVG 图表在断言渲染树节点名 |
 * | `scheduleOnJs` | 注入（默认立即跑） | PercentSlider 把 worklet 回调压进自己 `vi.hoisted` 的 `jsQueue`，不能硬编码进 kit |
 *
 * 两处**刻意合并**（合的都是「原本压根没有」那一档，不是把两种真语义抹平）：
 *
 * 1. `createAnimatedComponent` 手抄里是三档——缺席 / 直通 / 改名，kit 只留后两档，缺席折进 `passthrough`。
 *    缺席那 4 份（PercentSlider / LineTabs / TradeMarketTypeTabs / MarketsScreen）的被测组件本就不调它，
 *    原先调了就是 `TypeError`；给个直通值改不了任何断言。
 * 2. `scheduleOnJs` 默认 `(run) => run()`，于是 9 份都拿得到可用的 `runOnJS`——只有 PercentSlider 原本有它。
 *
 * 同理，轴以外的导出（`ReduceMotion` / `useEvent` / `withTiming` / `useAnimatedProps` / `useAnimatedReaction`）取九份的**并集**：
 * 手抄里缺这几个的文件，其被测组件本就不 import 它们（否则原先就会炸），补上是惰性的。
 *
 * 🔴 这三处「补宽」的安全性由**用例数不变**兜底（改动前后同为 203 files / 1555 tests 全绿）——
 * 数字变小就说明替身宽到让断言被静默跳过了，不是 kit 做对了。
 */
import { useState } from "react";

/** shared value 的三档语义，差异在「跨 render 稳不稳」与「`set` 写不写得进去」两维。 */
type SharedValueMode = "ephemeral" | "writable" | "frozen";

/** `useAnimatedStyle` / `useAnimatedProps` 的两档：返回描述符，还是立即求值。 */
type AnimatedValueMode = "descriptor" | "eager";

/** `Animated.createAnimatedComponent` 的两档：原样直通，还是改名成 `Animated<X>`。 */
type AnimatedComponentMode = "passthrough" | "rename";

interface SharedValue<T> {
  value: T;
  set: (next: T) => void;
}

export interface ReanimatedMockOptions {
  readonly sharedValue?: SharedValueMode;
  readonly animatedValues?: AnimatedValueMode;
  readonly animatedComponent?: AnimatedComponentMode;
  /** worklet 里 `runOnJS(fn)(…)` 的落点；默认立即跑，用例要排队就传自己的 queue。 */
  readonly scheduleOnJs?: (run: () => void) => void;
}

function createUseSharedValue(mode: SharedValueMode) {
  if (mode === "ephemeral") {
    return <T>(initial: T): SharedValue<T> => ({ value: initial, set: () => undefined });
  }
  if (mode === "frozen") {
    return <T>(initial: T): SharedValue<T> =>
      useState<SharedValue<T>>(() => ({ value: initial, set: () => undefined }))[0];
  }
  return <T>(initial: T): SharedValue<T> =>
    useState<SharedValue<T>>(() => {
      const shared: SharedValue<T> = {
        value: initial,
        set: (next: T) => (shared.value = next),
      };
      return shared;
    })[0];
}

function layoutAnimation(name: string) {
  return { duration: (duration: number) => ({ name, duration }) };
}

export function createReanimatedMock({
  sharedValue = "ephemeral",
  animatedValues = "descriptor",
  animatedComponent = "passthrough",
  scheduleOnJs = (run) => run(),
}: ReanimatedMockOptions = {}) {
  const evaluate =
    animatedValues === "eager"
      ? (read: () => object) => read()
      : (read: () => object) => ({ read });

  return {
    default: {
      View: "AnimatedView",
      Text: "AnimatedText",
      createAnimatedComponent: (component: unknown) =>
        animatedComponent === "rename" ? `Animated${String(component)}` : component,
    },
    ReduceMotion: { System: "system" },
    // layout animation 构造器（`entering={FadeIn.duration(…)}`）：只记名字与时长，jsdom 里不播动画。
    FadeIn: layoutAnimation("FadeIn"),
    FadeOut: layoutAnimation("FadeOut"),
    SlideInDown: layoutAnimation("SlideInDown"),
    SlideOutDown: layoutAnimation("SlideOutDown"),
    // CSS animations 的关键帧构造器（`Skeleton` 在模块体上调它建脉冲，ADR-0150）。
    css: { keyframes: (definitions: object) => ({ keyframes: definitions }) },
    // CSS transitions 的缓动构造器（`motionTokens` 在模块体上调它建 token）。
    cubicBezier: (x1: number, y1: number, x2: number, y2: number) => ({
      easingName: "cubicBezier",
      args: [x1, y1, x2, y2],
    }),
    runOnJS:
      (callback: (...args: unknown[]) => void) =>
      (...args: unknown[]) =>
        scheduleOnJs(() => callback(...args)),
    useAnimatedProps: evaluate,
    useAnimatedStyle: evaluate,
    // useEvent 的返回值直通成普通回调，用例才能把一帧 onPageScroll 喂进去。
    useEvent: (handler: unknown) => handler,
    useReducedMotion: () => false,
    useSharedValue: createUseSharedValue(sharedValue),
    // 动画目标值直通，测试断言的是「算出来要去哪」，不是缓动过程。
    withTiming: (target: number) => target,
  };
}
