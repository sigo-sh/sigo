// 自建原语 · 长按确认按钮（SIGLA-1027）—— 外观即 `Button`，按住期间叠一层 on-fill 填充从左推进到满。
// 只管手势与视觉：按下 → `onHoldStart`，松手 / 手指滑走（Pressable 判出界即 pressOut）→ `onHoldEnd`；
// 满时长恰好一次提交、松手复位的计时口径由调用方注入（`@sigla/trade-settings` 的 `useHoldToConfirm`，
// 与 web 共用）。无 onPress：单击不会提交。`loading`（提交在途）透传给 `Button`：转圈 + 按不动，进度层收起。
// 🔒 胶囊裁切只挂在进度层自己的裁剪窗上，外层不裁：iOS / Android 都不把父 View 裁切范围外的触摸派给子件，
// 外层一裁 Button 的 hitSlop 就失效，small / regular 档命中区缩回视觉高（ADR-0203 决策 5 的 44，SIGLA-1717）。
import type { ComponentProps } from "react";
import { View } from "react-native";

import { BUTTON_SIZE_HEIGHT } from "../../foundation/buttonSize";
import { capsule } from "../../foundation/radius";
import { Button } from "../../primitives/button/Button";

type HoldButtonProps = Omit<
  ComponentProps<typeof Button>,
  "onPress" | "onPressIn" | "onPressOut"
> & {
  /** 0 → 1 的长按进度。 */
  readonly progress: number;
  readonly onHoldStart: () => void;
  readonly onHoldEnd: () => void;
};

export function HoldButton({
  progress,
  onHoldStart,
  onHoldEnd,
  full,
  size = "large",
  ...buttonProps
}: HoldButtonProps) {
  const radius = capsule(BUTTON_SIZE_HEIGHT[size]);
  return (
    <View className={`relative ${full ? "w-full" : ""}`}>
      <Button
        {...buttonProps}
        size={size}
        full={full}
        onPressIn={onHoldStart}
        onPressOut={onHoldEnd}
      />
      {buttonProps.loading ? null : (
        <View
          testID={
            buttonProps.testID === undefined ? undefined : `${buttonProps.testID}-progress-clip`
          }
          pointerEvents="none"
          className="absolute inset-0 overflow-hidden"
          style={{ borderRadius: radius }}
        >
          <View
            testID={buttonProps.testID === undefined ? undefined : `${buttonProps.testID}-progress`}
            className="absolute inset-y-0 left-0 bg-on-fill/25"
            style={{ width: `${progress * 100}%` }}
          />
        </View>
      )}
    </View>
  );
}
