// 全 App 统一返回按钮（页头之外的落点：多段 sheet 的「回上一段」等）。
// iOS 26+ 走系统玻璃圆；旧系统 / Android 退回 36×36 无底圆形直箭头 JS 件（hitSlop 补到 44）。
import { Platform } from "react-native";

import { supportsLiquidGlass } from "../../foundation/liquidGlass.ts";
import { GlassIconButton } from "../../primitives/glass-icon-button/GlassIconButton.tsx";
import { IconButton } from "../../primitives/icon-button/IconButton.tsx";

interface BackButtonProps {
  onPress?: (() => void) | undefined;
  testID?: string | undefined;
}

export function BackButton({ onPress, testID }: BackButtonProps) {
  if (supportsLiquidGlass(Platform))
    return (
      <GlassIconButton
        name="arrow-back"
        accessibilityLabel="Back"
        onPress={onPress}
        testID={testID}
      />
    );
  return (
    <IconButton
      name="arrow-back"
      tone="strong"
      size={36}
      accessibilityLabel="Back"
      onPress={onPress}
      testID={testID}
    />
  );
}
