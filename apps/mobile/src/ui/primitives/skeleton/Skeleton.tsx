// 自建原语 · 骨架色块（SIGLA-643，承 SIGLA-618 裁决④）——**零新依赖**：脉冲走 Reanimated 4 原生
// CSS animation（ADR-0122「挂载即播/循环 ⇒ CSS animations」），不引任何 skeleton 库（候选全军覆没的
// 判据见 docs/spikes/mobile-rn-libs/feel-layer-FINDINGS.md §六）。
//
// 🔴 **不准改回 NativeWind 的 `animate-pulse`**（SIGLA-892）：那条路由 `react-native-css-interop` 在 JS
// 侧 `makeMutable` + `withRepeat(-1)` 驱动，卸载时不 `cancelAnimation` ⇒ 每个出现过的骨架都在 UI
// runtime 上留下一条永不结束的每帧回调，CPU 随使用时长单调上涨（实测 32 分钟累积 ~310 条）。
// CSS animation 由原生侧驱动、随视图卸载释放。mobile 的 `animate-*` / `transition-*` 类已被
// tailwind corePlugins + ESLint 双闸封死。
//
// 🔒 本仓骨架的价值不在 shimmer，而在**占住与就绪态一致的版式**：骨架承诺一个版式，真实版式
// 不同就是闪烁跳版。故调用方必须逐块对着就绪态排，别拿它当「万能灰条」。
//
// 色块只走主题 token（`bg-fill-2`，单源 platform/theme/palette.ts），**不写死颜色**：半透明填充叠在
// 页面底与卡片上都显形，不按所在底面分档（ADR-0195）。圆角与尺寸不给默认值——每处的就绪态圆角各不相同（`RAD` 各档名），
// 给了默认反而与调用方的 className 撞车（同优先级下谁赢取决于 CSS 顺序）。
import { createContext, use, type ReactNode } from "react";
import { Text } from "react-native";
import Animated, { css, useReducedMotion } from "react-native-reanimated";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { motionDurations, motionEasings } from "../../foundation/motionTokens";

// 与 Tailwind `animate-pulse` 逐项对齐（50% 处 opacity .5，2s，cubic-bezier(.4,0,.6,1)，无限），
// 迁移前后视觉不变。
const PULSE_KEYFRAMES = css.keyframes({
  from: { opacity: 1 },
  "50%": { opacity: 0.5 },
  to: { opacity: 1 },
});

const PULSE_STYLE = {
  animationName: PULSE_KEYFRAMES,
  animationDuration: motionDurations.skeletonPulse,
  animationTimingFunction: motionEasings.skeletonPulse,
  animationIterationCount: "infinite",
} as const;

/**
 * 子树的脉冲已由外层 `SkeletonBlocks` 统一驱动——内层 `Skeleton` 读到 true 就不再各起一条。
 *
 * 每条无限 CSS animation 都是 Reanimated 在 UI 线程上的一份每帧 shadow tree 提交；一屏列表骨架
 * 逐块各跑一条是 60 条/页，容器跑一条视觉等价（opacity 作用在整块上），开销降到 1 条。
 */
const PulseOwnedByBlocksContext = createContext(false);

/**
 * 脉冲样式的唯一判定：调用方允许 × 系统未开减弱动效 × 本屏在展示。
 *
 * 🔴 展示轴取自壳级失焦闸（`ScreenDemandBoundary`）：NativeTabs 让所有 tab 屏常驻，失焦屏数据被撤订阅、
 * 骨架就一直挂着——不按展示轴停，后台 tab 的几百条脉冲会持续占满主线程（实测冷启停 Home 时 220 个
 * 后台骨架吃掉主线程 ~80%）。sheet body 由 `Sheet` 另给需求（不继承「被盖满」暂停），照常脉冲。
 */
function usePulseStyle(allowed: boolean) {
  const reduceMotion = useReducedMotion();
  const { display } = useScreenDemand();
  return allowed && !reduceMotion && display ? PULSE_STYLE : undefined;
}

/**
 * 骨架色块的容器：对读屏整块隐形，并**统一驱动**整块的脉冲（内层 `Skeleton` 不再各自脉冲）。
 *
 * 🔴 因此容器内只放骨架色块：任何子节点都会跟着一起呼吸，`animated={false}` 的静态占位不要放进来。
 *
 * 色块只是量高度的尺子（有些块里还塞了透明的 `—` 撑字高），一个都不该被读出来；
 * 加载态该说的话只有外层 `accessibilityRole="progressbar"` 的那句 label。
 *
 * 🔴 隐形属性必须挂在**内层**：`accessibilityElementsHidden` 在 iOS 上连自身一起隐藏，
 * 挂到进度条根节点上会把那句 label 也一并吞掉。同 `LeverageSheetSkeleton` 的分层。
 */
export function SkeletonBlocks({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const pulseStyle = usePulseStyle(true);
  return (
    <Animated.View
      className={className}
      style={pulseStyle}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <PulseOwnedByBlocksContext value>{children}</PulseOwnedByBlocksContext>
    </Animated.View>
  );
}

export function Skeleton({
  className,
  animated = true,
  testID,
  matchText,
  children,
}: {
  /** 尺寸 / 圆角 / 间距——照就绪态那一块逐字排（`h-4 w-32 rounded-xs`）。给了 `matchText` 时高度改由它推导，这里不必再写 `h-*`。 */
  className: string;
  /**
   * false = 静态色块，不脉冲。留给「不是在加载」的占位（如 `LeverageSheetSkeleton` 的
   * 市场不可用态：那时脉冲会暗示「马上就有内容」，而实际上永远不会有）。
   *
   * `animated` 仅代表调用方是否**允许**动画；本组件还额外读取系统「减弱动态效果」开关
   *（`useReducedMotion()`）。系统开启时自动退化为静态色块——因为
   * reanimated CSS animation 不经过 `withX` 的 `ReduceMotion.System` 通道，不会自动跟随
   * 系统设置（详见 docs/spikes/mobile-rn-libs/reduce-motion-FINDINGS.md §4.3）。
   */
  animated?: boolean;
  testID?: string;
  /**
   * 就绪态那行字的 className（字号 / 字重 / 行高，不含颜色/margin）——原样复刻进一个透明
   * `Text` 当量高的尺子，免得每处手写 `children`。写死 `h-*` 会在系统字体档位与就绪态错开。
   * 与 `children` 二选一，都传时 `children` 优先。
   */
  matchText?: string;
  /**
   * 量高度用的透明文字（`<Text className="… text-transparent">—</Text>`）。
   * 手写口子，优先级高于 `matchText`——多数场景直接传 `matchText` 更省事。
   */
  children?: ReactNode;
}) {
  const pulseOwnedByBlocks = use(PulseOwnedByBlocksContext);
  const pulseStyle = usePulseStyle(animated && !pulseOwnedByBlocks);

  return (
    <Animated.View testID={testID} className={`bg-fill-2 ${className}`} style={pulseStyle}>
      {children ?? (matchText ? <Text className={`${matchText} text-transparent`}>—</Text> : null)}
    </Animated.View>
  );
}
