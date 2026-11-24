// 排序控件：列表头右侧的「当前排序列名 + 升降箭头」。
// 点列名 ⇒ 调用方开排序面板换列；点箭头 ⇒ 同列翻转升降序。两个触点各自独立可点、各自有读屏名。
import { Pressable, Text, View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import { Icon } from "../icon/Icon.tsx";
import { SORT_ARROW_ICON, sortDirectionLabel, type SortDirection } from "./sortDirection.ts";

interface SortControlProps {
  /** 当前排序列名（可见文案）；读屏名 = 「按 {label} 排序」。 */
  readonly label: string;
  readonly direction: SortDirection;
  /** 点列名：开排序面板换列。 */
  readonly onPressLabel: () => void;
  /** 点箭头：同列翻转升降序。 */
  readonly onToggleDirection: () => void;
  /** 前缀：列名触点 = `${testID}-trigger`，箭头触点 = `${testID}-direction`。 */
  readonly testID: string;
  /** 只收布局类（margin / flex / 宽度 / 定位）。 */
  readonly className?: string;
}

export function SortControl({
  label,
  direction,
  onPressLabel,
  onToggleDirection,
  testID,
  className,
}: SortControlProps) {
  const colors = useThemeColors();
  return (
    <View className={`shrink-0 flex-row items-center gap-[3px] ${className ?? ""}`}>
      <Pressable
        testID={`${testID}-trigger`}
        accessibilityRole="button"
        accessibilityLabel={`按 ${label} 排序`}
        hitSlop={8}
        onPress={onPressLabel}
      >
        <Text numberOfLines={1} className="text-label font-medium text-foreground">
          {label}
        </Text>
      </Pressable>
      <Pressable
        testID={`${testID}-direction`}
        accessibilityRole="button"
        accessibilityLabel={sortDirectionLabel(direction)}
        hitSlop={8}
        onPress={onToggleDirection}
      >
        <Icon name={SORT_ARROW_ICON[direction]} size={11} color={colors.foreground} />
      </Pressable>
    </View>
  );
}
