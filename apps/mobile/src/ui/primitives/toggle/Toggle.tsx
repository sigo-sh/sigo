// 原语 · 开关（mobile-ui-kit issue 02）—— 偏好/设置布尔项。
// iOS 走 `@expo/ui` 的 SwiftUI `Toggle`（SIGLA-1689 / ADR-0203 决策 2：拖动玻璃滑块归系统；
// iOS 27 视觉轨 63×28、滑块 37×24 内缩 2，布局框 61×28，FINDINGS §8 / SIGLA-1725），
// 打开色走专用 token `switch-track-on`（中性灰）而非 systemGreen（决策 4：绿色在交易 App 里是涨 / 多）；
// 不用前景色：系统滑块恒为白，暗色主题前景色也是白，开态滑块会整个看不见（SIGLA-1689 设备实测）。
// Android 退化成下面的 JS 自绘件（`JsToggle`），外观与 API 不变。
//
// JS 件视觉照稿（40×24 轨道、20 滑块）：开态 = primary 轨道 + primary-foreground 滑块，关态 = 前景色半透明轨 + 白滑块。
// 动效不照稿的 0.18s 线性过渡，按 iOS `UISwitch` 手感做：滑块位移 / 轨道换色走近似弹簧曲线，
// 按住时滑块向轨道中间拉长、松手回原宽。全部是点击触发的 state A→B ⇒ Reanimated 4 CSS transitions
// （ADR-0122 决策 3 / ADR-0150），颜色进 style 而非 className，过渡才看得到它。不支持拖拽切换。
//
// 可访问性（SIGLA-500）：纯图形控件没有任何子文本，不显式播报角色与开合态时读屏只能读出「按钮」。
// 故本体固定 `switch` 角色 + `accessibilityState.checked`，可访问名称由调用方注入
// （设置行 / 确认行的标题文字与开关是两个兄弟元素，名称不会被自动关联）。
import { useState } from "react";
import { Platform, Pressable } from "react-native";
import Animated from "react-native-reanimated";
import { Toggle as SwiftToggle } from "@expo/ui/swift-ui";
import {
  accessibilityIdentifier,
  labelsHidden,
  accessibilityLabel as swiftAccessibilityLabel,
  disabled as swiftDisabled,
  tint,
} from "@expo/ui/swift-ui/modifiers";

import { hapticSelection } from "../../../platform/haptics/haptics";
import { iosMetrics } from "../../../platform/theme/shape.generated";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { useThemeElevation } from "../../../platform/theme/useThemeElevation";
import { supportsLiquidGlass } from "../../foundation/liquidGlass";
import { motionDurations, motionEasings } from "../../foundation/motionTokens";
import { SwiftUIHost } from "../../infra/swift-ui-host/SwiftUIHost";

// 几何全走 style 数值、不走 className 刻度：NativeWind 默认 1rem = 14px，`w-10` 实为 35 而非 40，
// 位移按常量算就会让滑块冲出轨道。滑块位移 = 轨道内宽 − 滑块当前宽。
const TRACK_WIDTH = 40;
const TRACK_HEIGHT = 24;
const TRACK_PADDING = 2;
const THUMB_SIZE = 20;
/** 按住时的滑块宽（iOS 开关按下拉长约 1/3）。 */
const THUMB_PRESSED_WIDTH = 26;
// 原生开关的布局框首帧即占满，避免 Host 测量回传后再次撑高 auto sheet。
const NATIVE_TOGGLE_STYLE = {
  width: iosMetrics["toggle-layout-width"],
  height: iosMetrics["toggle-height"],
} as const;
const LEGACY_NATIVE_TOGGLE_STYLE = { width: 51, height: 31 } as const;

interface ToggleProps {
  on: boolean;
  onChange: (next: boolean) => void;
  /** 可访问名称——**必选**：本体零子文本，不传的话读屏只播报「开关」。 */
  accessibilityLabel: string;
  /** 不可操作（如账户级服务端值未到）：不派发、半透明、读屏播报 disabled。 */
  disabled?: boolean;
  testID?: string;
}

export function Toggle(props: ToggleProps) {
  return Platform.OS === "ios" ? <IosToggle {...props} /> : <JsToggle {...props} />;
}

// 先派发再震：「Haptics」偏好自己的开关要按**切换后**的偏好判断（关掉那下不震、打开那下震）。
function commitToggle(next: boolean, onChange: (next: boolean) => void) {
  onChange(next);
  hapticSelection(next ? "toggleOn" : "toggleOff");
}

function IosToggle({ on, onChange, accessibilityLabel, disabled, testID }: ToggleProps) {
  const colors = useThemeColors();
  return (
    // Host 挂 testID（点按锚点）；开合态锚点 `${testID}-on|off` 挂在 SwiftUI 开关本体上，UI flow 照旧断言。
    <SwiftUIHost
      style={supportsLiquidGlass(Platform) ? NATIVE_TOGGLE_STYLE : LEGACY_NATIVE_TOGGLE_STYLE}
      testID={testID}
    >
      <SwiftToggle
        isOn={on}
        onIsOnChange={(next) => commitToggle(next, onChange)}
        modifiers={[
          labelsHidden(),
          tint(colors.switchTrackOn),
          swiftDisabled(disabled === true),
          swiftAccessibilityLabel(accessibilityLabel),
          ...(testID === undefined
            ? []
            : [accessibilityIdentifier(`${testID}-${on ? "on" : "off"}`)]),
        ]}
      />
    </SwiftUIHost>
  );
}

function JsToggle({ on, onChange, accessibilityLabel, disabled, testID }: ToggleProps) {
  const colors = useThemeColors();
  const elevation = useThemeElevation();
  const [pressed, setPressed] = useState(false);
  // 按住中途被置为 disabled 时 onPressOut 未必送达 ⇒ 拉长态再与 disabled 取一次与，免得滑块卡在长态。
  const thumbWidth = pressed && disabled !== true ? THUMB_PRESSED_WIDTH : THUMB_SIZE;
  // 开态贴右：拉长时右缘不动、向左（轨道中间）长；关态贴左，向右长。
  const thumbOffset = on ? TRACK_WIDTH - TRACK_PADDING * 2 - thumbWidth : 0;
  const transition = {
    transitionDuration: motionDurations.toggle,
    transitionTimingFunction: motionEasings.toggle,
  };

  return (
    <Pressable
      testID={testID}
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: on, disabled: disabled === true }}
      disabled={disabled}
      // 轨道 40×24 低于 44pt 触控下限，四周补热区（不改视觉尺寸）。
      hitSlop={10}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      onPress={() => commitToggle(!on, onChange)}
      className={disabled ? "opacity-50" : undefined}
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
        {/* 滑块 testID 带开合态：UI flow 靠它判断开关当前值（纯图形控件无文本可断言）。 */}
        <Animated.View
          testID={testID === undefined ? undefined : `${testID}-${on ? "on" : "off"}`}
          className="rounded-full"
          style={{
            height: THUMB_SIZE,
            width: thumbWidth,
            backgroundColor: on ? colors.primaryForeground : colors.switchThumbOff,
            transform: [{ translateX: thumbOffset }],
            // 滑块浮在轨道上：control 档阴影（ADR-0195 决策 5）
            boxShadow: elevation.control,
            transitionProperty: ["width", "transform", "backgroundColor"],
            ...transition,
          }}
        />
      </Animated.View>
    </Pressable>
  );
}
