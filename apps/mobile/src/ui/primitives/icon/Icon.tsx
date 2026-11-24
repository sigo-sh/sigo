// 图标单门（Android）：渲染 Ionicons。字形名只收 foundation/iconName 映射表的键。
// iOS 由 metro 按平台后缀取 Icon.ios.tsx（SF Symbols）。
import { Ionicons } from "@expo/vector-icons";

import type { IconProps } from "./iconProps.ts";

export function Icon({
  name,
  size,
  color,
  style,
  accessible,
  accessibilityLabel,
  testID,
}: IconProps) {
  return (
    <Ionicons
      name={name}
      size={size}
      color={color}
      style={style}
      accessible={accessible ?? accessibilityLabel !== undefined}
      accessibilityLabel={accessibilityLabel}
      testID={testID}
    />
  );
}
