// 全 App 统一返回按钮（页头之外的落点：多段 sheet 的「回上一段」等；页头返回归原生导航栏，SIGLA-1696）。
// iOS 26+ 走系统字形玻璃圆（SF Symbol `chevron.backward`，与系统栏按钮同为视觉 44×44 玻璃圆——iOS 27 像素量，
// SIGLA-1718 / 1724，ADR-0203 决策 3 / 5）；iOS < 26 / Android 退回 36×36 无底圆形直箭头 JS 件（hitSlop 补到 44），
// tone="strong" 满对比（与同屏 star 等 muted 动作图标故意区分）。
// 调用点只传 onPress，光学左缘对齐仍留各落点自己的布局补偿。
import { Platform } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { supportsLiquidGlass } from "../../foundation/liquidGlass";
import { GlassIconButton } from "../../primitives/glass-icon-button/GlassIconButton";
import { IconButton } from "../../primitives/icon-button/IconButton";

interface BackButtonProps {
  onPress?: () => void;
  testID?: string;
}

export function BackButton({ onPress, testID }: BackButtonProps) {
  const { t } = useLingui();
  if (supportsLiquidGlass(Platform))
    return (
      <GlassIconButton
        symbol="chevron.backward"
        accessibilityLabel={t`Back`}
        onPress={onPress}
        testID={testID}
      />
    );
  return (
    <IconButton
      name="arrow-back"
      tone="strong"
      size={36}
      accessibilityLabel={t`Back`}
      onPress={onPress}
      testID={testID}
    />
  );
}
