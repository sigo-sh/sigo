// 开关 —— 偏好 / 设置布尔项。
// iOS / Android 共用同一 JS 自绘件（Herdbeat 没有 Berth 的 @expo/ui SwiftUI 分支，平台原生件归 HERD-20）。
// 开态 = primary 轨道 + primary-foreground 滑块，关态 = switchTrackOff 轨 + switchThumbOff 滑块。
// 点击触发的 state A→B ⇒ Reanimated 4 CSS transitions；颜色进 style 而非 className。
// 不支持拖拽切换。
//
// 可访问性：纯图形控件没有任何子文本，故本体固定 `switch` 角色 + `accessibilityState.checked`，
// 可访问名称由调用方注入（设置行的标题文字与开关是两个兄弟元素，名称不会被自动关联）。
import { useState } from "react";
import { Pressable } from "react-native";
import Animated from "react-native-reanimated";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { motionDurations, motionEasings } from "../../foundation/motionTokens";

// 几何全走 style 数值、不走 className 刻度：NativeWind 默认 1rem = 14px，`w-10` 实为 35 而非 40，
// 位移按常量算就会让滑块冲出轨道。滑块位移 = 轨道内宽 − 滑块当前宽。
const TRACK_WIDTH = 40;
const TRACK_HEIGHT = 24;
const TRACK_PADDING = 2;
const THUMB_SIZE = 20;
/** 按住时的滑块宽（iOS 开关按下拉长约 1/3）。 */
const THUMB_PRESSED_WIDTH = 26;

interface ToggleProps {
  on: boolean;
  onChange: (next: boolean) => void;
  /** 可访问名称 —— 必选：本体零子文本，不传的话读屏只播报「开关」。 */
  accessibilityLabel: string;
  /** 不可操作：不派发、半透明、读屏播报 disabled。 */
  disabled?: boolean;
  testID?: string;
}

export function Toggle({
  on,
  onChange,
  accessibilityLabel,
  disabled,
  testID,
}: ToggleProps) {
  const colors = useThemeColors();
  const [pressed, setPressed] = useState(false);
  // 按住中途被置为 disabled 时 onPressOut 未必送达 ⇒ 拉长态再与 disabled 取一次与。
  const thumbWidth = pressed && disabled !== true ? THUMB_PRESSED_WIDTH : THUMB_SIZE;
  // 开态贴右：拉长时右缘不动、向左（轨道中间）长；关态贴左，向右长。
  const thumbOffset = on ? TRACK_WIDTH - TRACK_PADDING * 2 - thumbWidth : 0;
  const transition = {
    transitionDuration: motionDurations.toggle,
    transitionTimingFunction: motionEasings.toggle,
  };

  return (
    <Pressable
      {...(testID === undefined ? {} : { testID })}
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: on, disabled: disabled === true }}
      disabled={disabled}
      // 轨道 40×24 低于 44pt 触控下限，四周补热区（不改视觉尺寸）。
      hitSlop={10}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      onPress={() => onChange(!on)}
      {...(disabled === true ? { className: "opacity-50" } : {})}
    >
      <Animated.View
        className="flex-row items-center rounded-full"
        style={{
          width: TRACK_WIDTH,
          height: TRACK_HEIGHT,
          padding: TRACK_PADDING,
          backgroundColor: on ? colors.primary : colors.switchTrackOff,
          transitionProperty: "backgroundColor",
          ...transition,
        }}
      >
        {/* 滑块 testID 带开合态：纯图形控件无文本可断言。 */}
        <Animated.View
          {...(testID === undefined
            ? {}
            : { testID: `${testID}-${on ? "on" : "off"}` })}
          className="rounded-full"
          style={{
            height: THUMB_SIZE,
            width: thumbWidth,
            backgroundColor: on ? colors.primaryForeground : colors.switchThumbOff,
            transform: [{ translateX: thumbOffset }],
            transitionProperty: ["width", "transform", "backgroundColor"],
            ...transition,
          }}
        />
      </Animated.View>
    </Pressable>
  );
}
