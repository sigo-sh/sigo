// 图表手势读数（scrub）的共享视觉件（SIGLA-682 收敛自 SIGLA-634 概率图 / SIGLA-635 资金费图两处）：
// 只读动画文字 / 十字线 / 交点 / 跟随时间戳。
//
// 全部只吃「命中索引 + 渲染期备好的表」，自己不算业务、不做格式化：索引由 UI 线程的命中测试写进
// SharedValue（`useChartScrubGesture`），文案由各屏自己的 readings 模块备好。
// geometry / text props 走 `useAnimatedProps`（ADR-0120 决策 2 指定：不每帧 setState）。
//
// 各图专用、参数化会硬塞的两件**刻意留在各自屏**：概率图的 `ScrubChip`（多线 chip 避让 + 翻边）与
// 资金费图的 `FundingScrubReadout`（读数色随正负）。
import type { ComponentProps } from "react";
import { TextInput, type TextInputProps } from "react-native";
import Animated, {
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";
import { Circle, Line, type CircleProps, type LineProps } from "react-native-svg";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { scrubValueAt, type ScrubPoint } from "./chartScrubMath";

const AnimatedTextInput = Animated.createAnimatedComponent(TextInput);
const AnimatedLine = Animated.createAnimatedComponent(Line);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/** `text` 是 TextInput 的原生 prop，RN 的 TS 类型没收（受控值走 `value`），此处补齐。 */
type AnimatedTextProps = TextInputProps & { readonly text?: string };
/** 要能收 `useAnimatedStyle` 的产物（比 RN 的 `StyleProp<TextStyle>` 宽一档），故从组件上取。 */
type AnimatedTextStyle = ComponentProps<typeof AnimatedTextInput>["style"];

/** 十字线吸附的锚点：x 定十字线位置，y 是交点默认贴的高度（缺省贴线时用）。 */
export interface ScrubTrackPoint extends ScrubPoint {
  readonly y: number;
}

/**
 * 一次 scrub 的公共输入：当前命中索引 + 锚线的像素点集（十字线的 x 从锚线取）。
 * 视觉件都要这两样，捆成一个类型免得逐个透传。
 */
export interface ScrubTrack {
  readonly index: SharedValue<number>;
  readonly points: readonly ScrubTrackPoint[];
}

/**
 * 跟着手指换文案的只读文字，**全程 UI 线程**，scrub 路径零 `runOnJS`。
 *
 * 为什么是只读 `TextInput` 而不是 `<Text>`：RN 的 `<Text>` 内容是子节点不是 prop，`useAnimatedProps`
 * 驱动不了；`TextInput` 的 `text` 是原生 prop，能在 UI 线程直写（Reanimated 生态的既有范式）。
 *
 * 🔴 **调用方必须给宽**（`className` 里带 `w-*`）：UI 线程直写 `text` 绕开了 RN 的排版测量，宽度靠
 * 内容自撑时实测会出现「读数整列宽 0 = 只剩线名」的随机漏字（SIGLA-634 在 simulator 上复现过一次）。
 */
export function ScrubReadout({
  index,
  values,
  fallback,
  className,
  style,
  testID,
}: {
  /** 当前命中的锚点索引（`NO_HIT` = 没在 scrub）。 */
  readonly index: SharedValue<number>;
  /** 与索引同空间的文案表。 */
  readonly values: readonly string[];
  /** 未 scrub（或该线在此索引无读数）时显示的文案。 */
  readonly fallback: string;
  readonly className?: string;
  readonly style?: AnimatedTextStyle;
  readonly testID?: string;
}) {
  const animatedProps = useAnimatedProps<AnimatedTextProps>(() => ({
    text: scrubValueAt(values, index.value) ?? fallback,
  }));

  return (
    <AnimatedTextInput
      animatedProps={animatedProps}
      defaultValue={fallback}
      editable={false}
      caretHidden
      // 只读展示件：不吃触摸（它与图同屏，吃了就抢走 scrub 手势），也不进无障碍焦点（旁边已有静态标签）。
      pointerEvents="none"
      accessible={false}
      testID={testID}
      className={className}
      style={[{ padding: 0, includeFontPadding: false }, style]}
    />
  );
}

/** 十字线本体——geometry props 走 `useAnimatedProps`，不每帧 setState。 */
export function ScrubCrosshair({
  track,
  top,
  bottom,
  color,
}: {
  readonly track: ScrubTrack;
  readonly top: number;
  readonly bottom: number;
  readonly color: string;
}) {
  // 🔴 必须先解构再进 worklet：worklet 闭包按**成员表达式的根标识符**捕获，写 `track.index.value`
  // 捕获的是整个 `track` 对象（同 `PercentSlider` 记下的那条序列化坑）。
  const { index, points } = track;
  const animatedProps = useAnimatedProps<LineProps>(() => {
    const point = scrubValueAt(points, index.value);
    if (point === undefined) return { opacity: 0, x1: 0, x2: 0 };
    return { opacity: 1, x1: point.x, x2: point.x };
  });

  return (
    <AnimatedLine
      animatedProps={animatedProps}
      y1={top}
      y2={bottom}
      stroke={color}
      strokeWidth={1}
    />
  );
}

/** 十字线与某条线的交点。 */
export function ScrubDot({
  track,
  ys,
  r,
  color,
}: {
  readonly track: ScrubTrack;
  /** 该线在各锚点索引上的 y（贴线）；缺省则贴锚线自己的点（单序列图各贴各的线即用此档）。 */
  readonly ys?: readonly number[];
  readonly r: number;
  readonly color: string;
}) {
  const { index, points } = track;
  const animatedProps = useAnimatedProps<CircleProps>(() => {
    const point = scrubValueAt(points, index.value);
    if (point === undefined) return { opacity: 0, cx: 0, cy: 0 };
    const y = ys === undefined ? point.y : scrubValueAt(ys, index.value);
    if (y === undefined) return { opacity: 0, cx: 0, cy: 0 };
    return { opacity: 1, cx: point.x, cy: y };
  });

  return <AnimatedCircle animatedProps={animatedProps} r={r} fill={color} />;
}

/** 跟随十字线的时间戳（横向跟随十字线，两端夹在绘图区内）。 */
export function ScrubTimestamp({
  track,
  timestamps,
  plotWidth,
  className,
  paddingClassName = "px-1 py-0.5",
  testID,
  textTestID,
}: {
  readonly track: ScrubTrack;
  readonly timestamps: readonly string[];
  readonly plotWidth: number;
  /** 时间文字的类，**必填**：🔴 必须带 `w-*`（见 `ScrubReadout` 的漏字坑）。给默认值会让「传了类但忘了宽」静默复发那个 bug。 */
  readonly className: string;
  /** 容器内边距——挂在图内（概率图）比挂在时间轴那一行上（资金费图）要多一档纵向呼吸。 */
  readonly paddingClassName?: string;
  readonly testID?: string;
  readonly textTestID?: string;
}) {
  const colors = useThemeColors();
  const { index, points } = track;
  // 自身宽度量出来才能居中 / 夹边；onLayout 是事件回调，不在 scrub 路径上。
  const labelWidth = useSharedValue(0);
  const animatedStyle = useAnimatedStyle(() => {
    const point = scrubValueAt(points, index.value);
    if (point === undefined) return { opacity: 0, transform: [{ translateX: 0 }] };
    const centered = point.x - labelWidth.value / 2;
    const maxX = Math.max(0, plotWidth - labelWidth.value);
    return { opacity: 1, transform: [{ translateX: Math.max(0, Math.min(centered, maxX)) }] };
  });

  return (
    <Animated.View
      pointerEvents="none"
      testID={testID}
      className={`absolute left-0 top-0 rounded-xs ${paddingClassName}`}
      style={[{ backgroundColor: colors.card }, animatedStyle]}
      onLayout={(event) => {
        labelWidth.value = event.nativeEvent.layout.width;
      }}
    >
      <ScrubReadout
        index={index}
        values={timestamps}
        fallback=""
        className={className}
        testID={textTestID}
      />
    </Animated.View>
  );
}
