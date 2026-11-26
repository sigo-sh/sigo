// 可排序列头：表头里的一格「列名 + 排序指示」，整格可点。
// 当前排序列 ⇒ 列名提亮 + 升 / 降箭头；其余可排序列 ⇒ 弱化列名 + 双向箭头。
// 点击后的排序规则归调用方，本件只认 `direction` 与 `onPress`。
import { Pressable, Text, type Insets } from "react-native";

import { useTypeRamp } from "../../../platform/theme/typeRamp.ts";
import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import { verticalHitSlop } from "../../foundation/hitTarget.ts";
import { Icon } from "../icon/Icon.tsx";
import {
  SORT_ARROW_ICON,
  sortDirectionLabel,
  type SortDirection,
} from "../sort-control/sortDirection.ts";

export type SortHeaderSize = "xs" | "sm";

/** 每档的类名、图标尺寸与字号阶梯档（hitSlop 按该档行高补足 44）。 */
const SIZE = {
  xs: { text: "text-caption", icon: 10, step: "caption" },
  sm: { text: "text-label", icon: 11, step: "label" },
} as const satisfies Readonly<
  Record<
    SortHeaderSize,
    { readonly text: string; readonly icon: number; readonly step: "caption" | "label" }
  >
>;

function hitSlopFor(lineHeight: number): Insets {
  return { ...verticalHitSlop(lineHeight), left: 6, right: 6 };
}

interface SortHeaderProps {
  /** 列名（可见文案，同时充当读屏名；当前排序列另以 accessibilityValue 念出方向）。 */
  readonly label: string;
  /** 本列是当前排序列时的方向；`null` = 可排序但当前未按它排。 */
  readonly direction: SortDirection | null;
  readonly onPress: () => void;
  readonly testID: string;
  /** xs = caption（密排表头）· sm = label（默认）。 */
  readonly size?: SortHeaderSize;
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
  const colors = useThemeColors();
  const active = direction !== null;
  const metrics = SIZE[size];
  const hitSlop = hitSlopFor(useTypeRamp()[metrics.step].lineHeight);
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      accessibilityValue={direction === null ? undefined : { text: sortDirectionLabel(direction) }}
      hitSlop={hitSlop}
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
