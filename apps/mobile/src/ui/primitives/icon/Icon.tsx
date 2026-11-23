// 原语 · 图标单门（ADR-0203 决策 8，SIGLA-1692）：Android 渲染 Ionicons（本文件），iOS 渲染 SF Symbols
// （`Icon.ios.tsx`，metro 按平台后缀取）。字形名只收 `foundation/iconName` 映射表的键，两端各取各的字形。
// 🔒 全仓不直接 import `@expo/vector-icons` / `expo-symbols`，一律走本原语（ESLint `ICON_SINGLE_DOOR_BANS`）。
//
// vitest 不认平台后缀，测试解析到本文件——既有断言里的 `Ionicons` 宿主元素照旧可查；iOS 那份由
// `Icon.ios.test.tsx` 直接 import 守。
// 读屏默认两端一致：给了 `accessibilityLabel` 才是元素，否则跳过（Ionicons 是 Text，不关会念私用区字形）。
import { Ionicons } from "@expo/vector-icons";

import type { IconProps } from "./iconProps";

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
