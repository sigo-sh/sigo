// 自建原语 · 百分比滑块（mobile-ui-kit issue 04；SIGLA-805 照新稿还原）—— 对照 ui.jsx `PercentSlider`：
// 0/25/50/75/Max notch + 拖拽 + 点轨道跳档 + 中性色填充（默认白，买/卖场景传 long/short）。
// 🔴 稿无文字档位行（原话 `no text labels — the notches are snap hints for a continuous value`），
// 故档位只剩圆点；被标签带走的「点一下精确跳档」由 Tap 手势补回（裸 Pan 的纯 tap 不提交，见
// `usePercentSliderInteraction`）。
// 手势与可见轨道在 UI 线程更新，结束时才回 JS 提交公开编辑意图。不引 slider 库。
// 交互数学全在 React-free 纯函数 percentSliderMath（与渲染解耦、单测覆盖）。
//
// iOS 走 `@expo/ui` 的 SwiftUI `Slider`（SIGLA-1689 / ADR-0203 决策 2：轨道 6、37×24 玻璃滑块归系统），
// `@expo/ui` 57 不暴露 ticks，档位圆点由 RN 画在轨道下方（不接手势）；系统滑杆没有「点轨道跳档」，这一条只剩 JS 件有。
// 跨档触觉照旧带 lastNotch 去重（`platform/haptics/AGENTS.md`「PercentSlider 跨档触觉」），只是从 UI 线程 worklet 挪到 JS 的 onValueChange。
// Android 退化成下面的 JS 自绘件。
import { useRef, useState } from "react";
import { Platform, View, type LayoutChangeEvent } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, type SharedValue } from "react-native-reanimated";
import { Slider as SwiftSlider } from "@expo/ui/swift-ui";
import { tint } from "@expo/ui/swift-ui/modifiers";

import { hapticSelection } from "../../../platform/haptics/haptics";
import { iosMetrics } from "../../../platform/theme/shape.generated";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { SwiftUIHost } from "../../infra/swift-ui-host/SwiftUIHost";
import { clampPercent, notchInBand, PERCENT_NOTCHES } from "./percentSliderMath";
import { usePercentSliderInteraction } from "./usePercentSliderInteraction";

interface PercentSliderProps {
  /** 当前百分比 [0,100]（受控）。 */
  value: number;
  /** 返回 false 表示公开编辑拒绝/no-op，视觉会立即恢复到受控值。 */
  onChange: (percent: number) => boolean | void;
  /** 市场/账户运行时身份；变化会作废仍在排队的旧手势提交。 */
  interactionIdentity?: string;
  /** 填充/滑块色，默认中性白（不用品牌 primary）；买/卖场景可传 long/short 色。 */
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

function PercentSliderBinding({ value, onChange, color }: PercentSliderProps) {
  const colors = useThemeColors();
  const fill = color ?? colors.foreground;
  // 🔴 必须解构出 `visualPercent` 再进 worklet，不能写 `interaction.visualPercent.value`：
  // worklet 闭包按**成员表达式的根标识符**捕获，写 `interaction.x` 捕获的是整个 `interaction`
  // 对象——它还挂着 `gesture`（一个手势实例）。react-native-worklets 0.10 在序列化闭包时
  // 深拷贝每个捕获值，遇到手势实例直接抛 `[Worklets] Cannot copy value of type 'PanGesture'`，
  // 表现为 PercentSlider 整屏 Render Error（Expo SDK 57 升级实测）。解构后闭包只捕获 SharedValue。
  const { visualPercent, gesture, setTrackWidth } = usePercentSliderInteraction({
    value,
    onChange,
  });
  const fillStyle = useAnimatedStyle(() => ({ width: `${visualPercent.value}%` }));
  const handleStyle = useAnimatedStyle(() => ({ left: `${visualPercent.value}%` }));
  const onTrackLayout = (event: LayoutChangeEvent) => setTrackWidth(event.nativeEvent.layout.width);

  return (
    <View className="px-0.5 py-1.5">
      <GestureDetector gesture={gesture}>
        <View testID="percent-slider-track" className="h-6 justify-center" onLayout={onTrackLayout}>
          {/* 轨道底 */}
          <View className="bg-fill absolute right-0.5 left-0.5 h-0.5 rounded-full" />
          {/* 已填充 */}
          <Animated.View
            testID="percent-slider-fill"
            className="absolute left-0.5 h-0.5 rounded-full"
            style={[{ backgroundColor: fill }, fillStyle]}
          />
          {/* 档位圆点（稿是实心无描边） */}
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
            className="bg-fill-2 absolute h-4 w-4 rounded-full border-2"
            style={[{ marginLeft: -8, borderColor: fill }, handleStyle]}
          />
        </View>
      </GestureDetector>
    </View>
  );
}

/** 系统滑块宽 37（FINDINGS §7）：轨道两端各缩进半个滑块，档位点跟着缩进才与滑块中心对齐。 */
const NATIVE_THUMB_HALF_WIDTH = iosMetrics["slider-thumb-width"] / 2;
// SwiftUI Slider 的实测固有高度：首帧即预留，避免 matchContents 从 0 → 31pt 后撑高 auto sheet。
const NATIVE_SLIDER_STYLE = { height: iosMetrics["slider-layout"] } as const;

function IosPercentSlider({ value, onChange, color }: PercentSliderProps) {
  const colors = useThemeColors();
  const fill = color ?? colors.foreground;
  const percent = clampPercent(value || 0);
  // 本次手势的两个去重位：跨档触觉（null = 落在两档之间）与已提交的整数百分点。
  const lastNotch = useRef<number | null>(null);
  const lastCommitted = useRef<number | null>(null);
  const rejected = useRef(false);
  // 松手后滑块以受控值为准（同 JS 件的 settle）：提交被拒、或回流值与手指处不同（lot 截断 / 钳制）时
  // 系统滑块收不到能纠正它的新 prop、会停在手指处 ⇒ 换 key 重挂，回到受控值。
  const [resetKey, setResetKey] = useState(0);

  const onValueChange = (raw: number) => {
    const next = clampPercent(Math.round(raw));
    const notch = notchInBand(next);
    if (notch !== lastNotch.current) {
      lastNotch.current = notch;
      if (notch !== null) hapticSelection();
    }
    if (next === lastCommitted.current) return;
    lastCommitted.current = next;
    rejected.current = onChange(next) === false;
  };

  const onEditingChanged = (isEditing: boolean) => {
    if (isEditing) {
      lastNotch.current = notchInBand(percent);
      lastCommitted.current = percent;
      rejected.current = false;
      return;
    }
    if (rejected.current || lastCommitted.current !== percent) setResetKey((key) => key + 1);
  };

  return (
    <View className="py-1.5">
      <SwiftUIHost key={resetKey} style={NATIVE_SLIDER_STYLE}>
        <SwiftSlider
          value={percent}
          min={0}
          max={100}
          step={1}
          onValueChange={onValueChange}
          onEditingChanged={onEditingChanged}
          modifiers={[tint(fill)]}
        />
      </SwiftUIHost>
      <View
        pointerEvents="none"
        className="h-1"
        style={{ marginHorizontal: NATIVE_THUMB_HALF_WIDTH }}
      >
        {PERCENT_NOTCHES.map((t) => (
          <View
            key={t}
            testID={`percent-slider-notch-${t}`}
            className="absolute h-1 w-1 rounded-full"
            style={{
              left: `${t}%`,
              marginLeft: -2,
              backgroundColor: percent >= t ? fill : colors.border,
            }}
          />
        ))}
      </View>
    </View>
  );
}

export function PercentSlider(props: PercentSliderProps) {
  const bindingKey = props.interactionIdentity ?? "default";
  return Platform.OS === "ios" ? (
    <IosPercentSlider key={bindingKey} {...props} />
  ) : (
    <PercentSliderBinding key={bindingKey} {...props} />
  );
}
