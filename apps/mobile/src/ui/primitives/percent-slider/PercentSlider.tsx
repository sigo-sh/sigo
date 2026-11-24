// 百分比滑块 —— 0/25/50/75/Max notch + 拖拽 + 点轨道跳档 + 中性色填充。
// 稿无文字档位行，档位只剩圆点；「点一下精确跳档」由 Tap 手势补回。
// 手势与可见轨道在 UI 线程更新，结束时才提交公开编辑意图；不引 slider 库。
// 交互数学全在 React-free 纯函数 percentSliderMath（与渲染解耦、单测覆盖）。
//
// Herdbeat 版在 iOS / Android 共用同一 JS 自绘件（Berth 的 iOS SwiftUI 分支依赖 @expo/ui
// 与 SwiftUIHost，属于 HERD-20 的导航/浮层范围）；两端 API 与行为一致。
import { View, type LayoutChangeEvent } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  type SharedValue,
} from "react-native-reanimated";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { clampPercent, PERCENT_NOTCHES } from "./percentSliderMath";
import { usePercentSliderInteraction } from "./usePercentSliderInteraction";

interface PercentSliderProps {
  /** 当前百分比 [0,100]（受控）。 */
  value: number;
  /** 返回 false 表示公开编辑拒绝 / no-op，视觉会立即恢复到受控值。 */
  onChange: (percent: number) => boolean | void;
  /** 外部运行时身份；变化会作废仍在排队的旧手势提交。 */
  interactionIdentity?: string;
  /** 填充 / 滑块色，默认中性前景色。 */
  color?: string;
}

function SliderNotch({
  percent,
  visualPercent,
  fill,
  inactiveFill,
}: {
  readonly percent: number;
  readonly visualPercent: SharedValue<number>;
  readonly fill: string;
  readonly inactiveFill: string;
}) {
  const animatedStyle = useAnimatedStyle(() => ({
    backgroundColor: visualPercent.value >= percent ? fill : inactiveFill,
  }));
  return (
    <Animated.View
      className="absolute h-1.5 w-1.5 rounded-full"
      style={[{ left: `${percent}%`, marginLeft: -3 }, animatedStyle]}
    />
  );
}

export function PercentSlider({
  value,
  onChange,
  interactionIdentity,
  color,
}: PercentSliderProps) {
  const colors = useThemeColors();
  const fill = color ?? colors.foreground;
  // 必须解构出 `visualPercent` 再进 worklet：worklet 闭包按成员表达式的根标识符捕获。
  const { visualPercent, gesture, setTrackWidth } =
    usePercentSliderInteraction({
      value,
      onChange,
      interactionIdentity,
    });
  const fillStyle = useAnimatedStyle(() => ({
    width: `${visualPercent.value}%`,
  }));
  const handleStyle = useAnimatedStyle(() => ({
    left: `${visualPercent.value}%`,
  }));
  const onTrackLayout = (event: LayoutChangeEvent) =>
    setTrackWidth(event.nativeEvent.layout.width);

  return (
    <View className="px-0.5 py-1.5">
      <GestureDetector gesture={gesture}>
        <View
          testID="percent-slider-track"
          className="h-6 justify-center"
          onLayout={onTrackLayout}
          accessibilityRole="adjustable"
          accessibilityValue={{
            min: 0,
            max: 100,
            now: clampPercent(value || 0),
          }}
        >
          {/* 轨道底 */}
          <View className="absolute right-0.5 left-0.5 h-0.5 rounded-full bg-fill" />
          {/* 已填充 */}
          <Animated.View
            testID="percent-slider-fill"
            className="absolute left-0.5 h-0.5 rounded-full"
            style={[{ backgroundColor: fill }, fillStyle]}
          />
          {/* 档位圆点（实心无描边） */}
          {PERCENT_NOTCHES.map((t) => (
            <SliderNotch
              key={t}
              percent={t}
              visualPercent={visualPercent}
              fill={fill}
              inactiveFill={colors.border}
            />
          ))}
          {/* 拖拽手柄 */}
          <Animated.View
            testID="percent-slider-handle"
            className="absolute h-4 w-4 rounded-full border-2 bg-fill-2"
            style={[{ marginLeft: -8, borderColor: fill }, handleStyle]}
          />
        </View>
      </GestureDetector>
    </View>
  );
}
