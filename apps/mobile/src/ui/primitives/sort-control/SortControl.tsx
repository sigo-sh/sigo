// 自建原语 · 排序控件（SIGLA-1601，ADR-0185）—— 列表头右侧的「当前排序列名 + 升降箭头」：
// 点列名 ⇒ 调用方开 `Sort by` ChoiceSheet 换列；点箭头 ⇒ 同列翻转升降序。两个触点各自独立可点、各自有读屏名。
// Leaderboard / Funding Comparison / Vaults 共用，收敛此前三屏逐字相同的手写。
//
// 判据：排序键多、列头摆不下 ⇒ 本件（排序 sheet 型）；每列各自可点切换 ⇒ `SortHeader`（逐列切换型）；
// 工具栏里与筛选下拉并排的「Sort: X」⇒ `DropButton`。
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Icon } from "../icon/Icon";
import { SORT_ARROW_ICON, useSortDirectionLabel, type SortDirection } from "./sortDirection";

interface SortControlProps {
  /** 当前排序列名（可见文案）；读屏名 = 「Sort by {label}」。 */
  readonly label: string;
  readonly direction: SortDirection;
  /** 点列名：开排序 sheet 换列。 */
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
  const { i18n } = useLingui();
  const directionLabel = useSortDirectionLabel();
  const colors = useThemeColors();
  return (
    <View className={`shrink-0 flex-row items-center gap-[3px] ${className ?? ""}`}>
      <Pressable
        testID={`${testID}-trigger`}
        accessibilityRole="button"
        accessibilityLabel={i18n._(msg({ message: `Sort by ${ph({ column: label })}` }))}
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
        accessibilityLabel={directionLabel(direction)}
        hitSlop={8}
        onPress={onToggleDirection}
      >
        <Icon name={SORT_ARROW_ICON[direction]} size={11} color={colors.foreground} />
      </Pressable>
    </View>
  );
}
