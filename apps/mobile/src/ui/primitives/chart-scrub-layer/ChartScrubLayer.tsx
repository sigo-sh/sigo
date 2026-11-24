// 图表手势读数的共享视觉件：只读动画文字 / 十字线 / 交点 / 跟随时间戳。
// 全部只吃「命中索引 + 渲染期备好的表」，自己不算业务、不做格式化：索引由 UI 线程的命中测试
// 写进 SharedValue（`useChartScrubGesture`），文案由调用方备好。
import type { ComponentProps } from "react";
import { TextInput, type TextInputProps } from "react-native";
import Animated, {
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";
import { Circle, Line, type CircleProps, type LineProps } from "react-native-svg";

import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import { scrubValueAt, type ScrubPoint } from "./chartScrubMath.ts";

const AnimatedTextInput = Animated.createAnimatedComponent(TextInput);
const AnimatedLine = Animated.createAnimatedComponent(Line);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/** `text` 是 TextInput 的原生 prop，RN 的 TS 类型没收（受控值走 `value`），此处补齐。 */
type AnimatedTextProps = TextInputProps & { readonly text?: string };
type AnimatedTextStyle = ComponentProps<typeof AnimatedTextInput>["style"];

/** 十字线吸附的锚点：x 定十字线位置，y 是交点默认贴的高度。 */
export interface ScrubTrackPoint extends ScrubPoint {
  readonly y: number;
}

/** 一次 scrub 的公共输入：当前命中索引 + 锚线的像素点集。 */
export interface ScrubTrack {
  readonly index: SharedValue<number>;
  readonly points: readonly ScrubTrackPoint[];
}

/**
 * 跟着手指换文案的只读文字，全程 UI 线程，scrub 路径零 `runOnJS`。
 * 调用方必须给宽（`className` 里带 `w-*`）：UI 线程直写 `text` 绕开测量。
 */
export function ScrubReadout({
  index,
  values,
  fallback,
  className,
  style,
  testID,
}: {
  readonly index: SharedValue<number>;
  readonly values: readonly string[];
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
      pointerEvents="none"
      accessible={false}
      {...(testID === undefined ? {} : { testID })}
      {...(className === undefined ? {} : { className })}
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
  /** 该线在各锚点索引上的 y；缺省则贴锚线自己的点。 */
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

/** 跟随十字线的时间戳（横向跟随，两端夹在绘图区内）。 */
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
  /** 时间文字的类，必填：必须带 `w-*`（同 `ScrubReadout`）。 */
  readonly className: string;
  readonly paddingClassName?: string;
  readonly testID?: string;
  readonly textTestID?: string;
}) {
  const colors = useThemeColors();
  const { index, points } = track;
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
        {...(textTestID === undefined ? {} : { testID: textTestID })}
      />
    </Animated.View>
  );
}
