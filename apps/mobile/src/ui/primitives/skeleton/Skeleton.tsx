// 骨架色块：零新依赖，脉冲走 Reanimated 4 原生 CSS animation。
// 本仓骨架的价值是占住与就绪态一致的版式，不是 shimmer；调用方逐块对着就绪态排。
import { createContext, use, type ReactNode } from "react";
import { Text } from "react-native";
import Animated, { css, useReducedMotion } from "react-native-reanimated";

import { motionDurations, motionEasings } from "../../foundation/motionTokens.ts";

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

/** 外层 SkeletonBlocks 已统一驱动脉冲时，内层 Skeleton 不再各起一条。 */
const PulseOwnedByBlocksContext = createContext(false);

function usePulseStyle(allowed: boolean) {
  const reduceMotion = useReducedMotion();
  return allowed && !reduceMotion ? PULSE_STYLE : undefined;
}

/**
 * 骨架容器：对读屏整块隐形，并统一驱动整块的脉冲。容器内只放骨架色块。
 * 隐形属性挂在内层 View：iOS 上挂到根节点会把外层进度条 label 一起吞掉。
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
      {...(className === undefined ? {} : { className })}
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
  /** 尺寸 / 圆角 / 间距——照就绪态那一块逐字排。 */
  className: string;
  /** false = 静态色块，不脉冲（市场不可用这类永久态）。 */
  animated?: boolean;
  testID?: string;
  /** 就绪态那行字的 className（字号 / 字重 / 行高，不含颜色）——原样复刻成透明 Text 量高。 */
  matchText?: string;
  /** 量高用的透明文字，优先级高于 matchText。 */
  children?: ReactNode;
}) {
  const pulseOwnedByBlocks = use(PulseOwnedByBlocksContext);
  const pulseStyle = usePulseStyle(animated && !pulseOwnedByBlocks);

  return (
    <Animated.View testID={testID} className={`bg-fill-regular ${className}`} style={pulseStyle}>
      {children ?? (matchText ? <Text className={`${matchText} text-transparent`}>—</Text> : null)}
    </Animated.View>
  );
}
