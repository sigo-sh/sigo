// 勾选方框 —— 纯视觉：未选 = 透明底 + 1px `fg-subtle` 边；选中 = `--fill-primary` 实底 + 勾。
// 未选边吃 `fg-subtle`（而非全局 `border`）：深色档的 border 对 bg 只有约 1.1:1，
// 方框会整块隐形；text-3 通过 WCAG 1.4.11 控件边界 3:1。
//
// 🔒 不带 Pressable、不带 a11y：可点与 `accessibilityRole="checkbox"` 归外层行，
// 原语再套一层可点节点会让读屏把同一个控件念两遍。
import { View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import { Icon } from "../icon/Icon.tsx";

const SIZE_STYLES = {
  md: { box: "h-[18px] w-[18px] rounded-xs", icon: 12 },
  sm: { box: "h-[14px] w-[14px] rounded-xs", icon: 10 },
} as const;

export function Checkbox({
  checked,
  size = "md",
}: {
  readonly checked: boolean;
  readonly size?: "sm" | "md";
}) {
  const colors = useThemeColors();
  const { box, icon } = SIZE_STYLES[size];
  return (
    <View
      // 两态都有 1px 边，只有边色与底色随勾选切换。
      className={`items-center justify-center border ${box} ${
        checked ? "border-fill-primary bg-fill-primary" : "border-fg-subtle"
      }`}
    >
      {checked && <Icon name="checkmark" size={icon} color={colors.fgOnPrimary} />}
    </View>
  );
}
