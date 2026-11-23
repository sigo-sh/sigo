// 原语 · 图标单门的 iOS 实现（ADR-0203 决策 8，SIGLA-1692）：`expo-symbols` 的 `SymbolView` 画 SF Symbol，
// 字形由 `foundation/iconName` 映射表决定，粗细 / 光学对齐归系统。Android 与测试走同目录 `Icon.tsx`。
//
// `SymbolView` 是原生 View 不是 Text：读屏只在给了 `accessibilityLabel` 时才把它当元素，
// 纯装饰图标（`accessible={false}`）天然跳过，与 Ionicons 的 Text 字形行为对齐。
import { SymbolView } from "expo-symbols";

import { ICON_SF_SYMBOLS } from "../../foundation/iconName";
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
