// 玻璃圆按钮（Android / iOS < 26 退化）：实底圆形图标按钮，结构与 iOS 26 玻璃版一致。
// iOS 26+ 由 metro 取 `GlassIconButton.ios.tsx` 的系统玻璃按钮。
import { Pressable } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import { hitSlopFor } from "../../foundation/hitTarget.ts";
import type { IconName } from "../../foundation/iconName.ts";
import { capsule } from "../../foundation/radius.ts";
import { Icon } from "../icon/Icon.tsx";

interface GlassIconButtonProps {
  readonly name: IconName;
  readonly accessibilityLabel: string;
  readonly onPress?: (() => void) | undefined;
  readonly variant?: "glass" | "prominent";
  readonly disabled?: boolean;
  readonly testID?: string | undefined;
}

/** 与 iOS 26 系统栏按钮同视觉高度（44）的圆形按钮。 */
const SIZE = 44;

export function GlassIconButton({
  name,
  accessibilityLabel,
  onPress,
  variant = "glass",
  disabled = false,
  testID,
}: GlassIconButtonProps) {
  const colors = useThemeColors();
  const prominent = variant === "prominent" && !disabled;
  const iconColor = disabled
    ? colors.disabledText
    : prominent
      ? colors.primaryForeground
      : colors.foreground;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={disabled ? { disabled: true } : undefined}
      disabled={disabled}
      onPress={onPress}
      hitSlop={hitSlopFor(SIZE)}
      className={`items-center justify-center ${prominent ? "bg-primary" : "bg-fill"} active:opacity-75`}
      style={{ width: SIZE, height: SIZE, borderRadius: capsule(SIZE) }}
    >
      <Icon name={name} size={18} color={iconColor} />
    </Pressable>
  );
}
