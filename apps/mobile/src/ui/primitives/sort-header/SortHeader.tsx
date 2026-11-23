// 自建原语 · 可排序列头（SIGLA-1601，ADR-0185）—— 表头里的一格「列名 + 排序指示」，整格可点：
// 当前排序列 ⇒ 列名提亮 + 升 / 降箭头；其余可排序列 ⇒ 弱化列名 + 双向箭头（提示「可点排序」）。
// 点击后的排序规则（同列翻转 / 换列从哪个方向起 / 预设轮换）归调用方，本件只认 `direction` 与 `onPress`。
// 行情列表表头（Vol / 24h）与 Earn 储备表头（Asset / APY / 我的数量）共用，收敛此前两份手写（一份画三角、一份画箭头）。
//
// 判据：每列各自可点切换 ⇒ 本件；只作列名、不可排序 ⇒ 普通 `Text`；
// 排序键多、列头摆不下、靠 sheet 换列 ⇒ `SortControl`。
import { Pressable, Text, type Insets } from "react-native";

import { typeRamp } from "../../../platform/theme/typeRamp.generated";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { verticalHitSlop } from "../../foundation/hitTarget";
import { Icon } from "../icon/Icon";
import {
  SORT_ARROW_ICON,
  useSortDirectionLabel,
  type SortDirection,
} from "../sort-control/sortDirection";

export type SortHeaderSize = "xs" | "sm";

// 命中区：列头视觉高 = 字行高（箭头更小），上下补到 44（HIG，ADR-0203 决策 5）；左右只补 6——
// 相邻列头紧挨着，横向补到 44 会互相压住。
const SIZE = {
  xs: {
    text: "text-caption",
    icon: 10,
    hitSlop: { ...verticalHitSlop(typeRamp.caption.lineHeight), left: 6, right: 6 },
  },
  sm: {
    text: "text-label",
    icon: 11,
    hitSlop: { ...verticalHitSlop(typeRamp.label.lineHeight), left: 6, right: 6 },
  },
} as const satisfies Readonly<
  Record<SortHeaderSize, { readonly text: string; readonly icon: number; readonly hitSlop: Insets }>
>;

interface SortHeaderProps {
  /** 列名（可见文案，同时充当读屏名；当前排序列另以 accessibilityValue 念出方向）。 */
  readonly label: string;
  /** 本列是当前排序列时的方向；`null` = 可排序但当前未按它排。 */
  readonly direction: SortDirection | null;
  readonly onPress: () => void;
  readonly testID: string;
  /** xs = caption（行情列表密排表头）· sm = label（默认）。 */
  readonly size?: SortHeaderSize;
  /** 列内对齐：数值列右对齐给 `end`。 */
  readonly align?: "start" | "end";
  /** 只收布局类（宽度 / flex / margin）。 */
  readonly className?: string;
}

export function SortHeader({
  label,
  direction,
  onPress,
  testID,
  size = "sm",
  align = "start",
  className,
}: SortHeaderProps) {
  const directionLabel = useSortDirectionLabel();
  const colors = useThemeColors();
  const active = direction !== null;
  const metrics = SIZE[size];
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      accessibilityValue={direction === null ? undefined : { text: directionLabel(direction) }}
      hitSlop={metrics.hitSlop}
      onPress={onPress}
      className={`flex-row items-center gap-[3px] ${align === "end" ? "justify-end" : ""} ${className ?? ""}`}
    >
      <Text
        numberOfLines={1}
        className={`${metrics.text} font-medium ${active ? "text-foreground" : "text-muted-foreground"}`}
      >
        {label}
      </Text>
      <Icon
        name={active ? SORT_ARROW_ICON[direction] : "swap-vertical"}
        size={metrics.icon}
        color={active ? colors.foreground : colors.text3}
      />
    </Pressable>
  );
}
