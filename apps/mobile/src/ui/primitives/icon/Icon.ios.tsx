// 图标单门的 iOS 实现：expo-symbols 的 SymbolView 画 SF Symbol，字形由 foundation/iconName 映射。
// Android 与测试解析到同目录 Icon.tsx。
import { SymbolView } from "expo-symbols";

import { ICON_SF_SYMBOLS } from "../../foundation/iconName.ts";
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
    <SymbolView
      name={ICON_SF_SYMBOLS[name]}
      size={size}
      tintColor={color}
      type="monochrome"
      style={style}
      accessible={accessible ?? accessibilityLabel !== undefined}
      accessibilityLabel={accessibilityLabel}
      testID={testID}
    />
  );
}
