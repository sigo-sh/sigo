// 长按确认按钮 —— 外观即 `Button`，按住期间叠一层填充从左推进到满，满时长恰好提交一次。
// 只管手势、计时与视觉：按下开始计时，松手 / 手指滑走 / 置为禁用即取消；
// 满时长调 `onConfirm`，之后松手不会再触发。计时口径收在本件里，不再依赖 Berth 的
// `@sigla/trade-settings` 业务 hook。无 onPress：单击不会提交。
// `loading`（提交在途）透传给 `Button`：转圈 + 按不动，进度层收起。
// 🔒 胶囊裁切只挂在进度层自己的裁剪窗上，外层不裁：否则 Button 的 hitSlop 会失效。
import {
  useEffect,
  useEffectEvent,
  useState,
  type ComponentProps,
} from "react";
import { View } from "react-native";
import Animated from "react-native-reanimated";

import { BUTTON_SIZE_HEIGHT } from "../../foundation/buttonSize";
import { capsule } from "../../foundation/radius";
import { motionEasings } from "../../foundation/motionTokens";
import { Button } from "../../primitives/button/Button";

/** 长按确认时长（ms）；调用方可用 `duration` 覆盖。 */
const HOLD_DURATION_MS = 900;

/** 进度层底色跟着按钮前景色走，保证在任意变体上都看得见。 */
const PROGRESS_TINT = {
  primary: "bg-primary-foreground/25",
  secondary: "bg-foreground/25",
  outline: "bg-foreground/25",
  ghost: "bg-foreground/25",
  link: "bg-foreground/25",
  destructive: "bg-destructive-foreground/25",
} as const;

type HoldButtonProps = Omit<
  ComponentProps<typeof Button>,
  "onPress" | "onPressIn" | "onPressOut"
> & {
  /** 按住满时长后提交一次。 */
  readonly onConfirm: () => void;
  /** 长按确认时长（ms），默认 900。 */
  readonly duration?: number;
};

export function HoldButton({
  onConfirm,
  duration = HOLD_DURATION_MS,
  variant = "primary",
  full,
  size = "large",
  disabled,
  loading,
  ...buttonProps
}: HoldButtonProps) {
  const [holding, setHolding] = useState(false);
  const confirm = useEffectEvent(onConfirm);
  const inert = disabled === true || loading === true;
  const radius = capsule(BUTTON_SIZE_HEIGHT[size]);

  useEffect(() => {
    if (!holding) return;
    const timer = setTimeout(() => {
      setHolding(false);
      confirm();
    }, duration);
    return () => clearTimeout(timer);
  }, [holding, duration]);

  const progress = holding ? 1 : 0;

  return (
    <View className={`relative ${full ? "w-full" : ""}`}>
      <Button
        {...buttonProps}
        variant={variant}
        size={size}
        {...(full === true ? { full: true } : {})}
        disabled={inert}
        {...(loading === true ? { loading: true } : {})}
        onPressIn={() => {
          if (!inert) setHolding(true);
        }}
        onPressOut={() => setHolding(false)}
      />
      {loading === true ? null : (
        <View
          testID={
            buttonProps.testID === undefined
              ? undefined
              : `${buttonProps.testID}-progress-clip`
          }
          pointerEvents="none"
          className="absolute inset-0 overflow-hidden"
          style={{ borderRadius: radius }}
        >
          <Animated.View
            testID={
              buttonProps.testID === undefined
                ? undefined
                : `${buttonProps.testID}-progress`
            }
            className={`absolute inset-y-0 left-0 ${PROGRESS_TINT[variant]}`}
            style={{
              width: `${progress * 100}%`,
              transitionProperty: "width",
              transitionDuration: duration,
              transitionTimingFunction: motionEasings.toggle,
            }}
          />
        </View>
      )}
    </View>
  );
}
