// 卡片填充面 —— 圆角 + 枚举内边距；整卡可点（onPress）渲染成 Pressable。
import type { ReactNode } from "react";
import {
  Platform,
  Pressable,
  View,
  type AccessibilityRole,
  type AccessibilityState,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from "react-native";

import { iosMetrics } from "../../../platform/theme/shape.generated.ts";
import { RAD } from "../../foundation/radius.ts";

const CARD_PADDING = {
  none: { padding: 0 },
  sm: { padding: 12 },
  md: { padding: 14 },
  lg: { padding: 16 },
  xl: { padding: 20 },
  row: { paddingHorizontal: 14, paddingVertical: 12 },
} as const satisfies Record<string, ViewStyle>;
export type CardPadding = keyof typeof CARD_PADDING;

const IOS_INSET_GROUPED_RADIUS = iosMetrics["grouped-radius"];

/** 圆角档：`RAD` 具名档，或 `grouped`（设置分组卡，按平台取值）。 */
export type CardRadius = keyof typeof RAD | "grouped";

function cardRadius(radius: CardRadius): number {
  if (radius !== "grouped") return RAD[radius];
  return Platform.OS === "ios" ? IOS_INSET_GROUPED_RADIUS : RAD.card;
}

interface CardProps extends Omit<ViewProps, "children" | "style"> {
  children: ReactNode;
  /** 只收布局类（flex / gap / 外边距 / 尺寸 / overflow），底色、圆角、内边距归本原语。 */
  className?: string;
  /** 内边距档，默认 `lg`（16）。 */
  pad?: CardPadding;
  /** 圆角档（`RAD` 具名档，不收数值）。默认 `card`。 */
  radius?: CardRadius;
  /** 选中态（当前账户 / 已选选项）：底色抬到 `fill`。 */
  selected?: boolean;
  /** 整卡可点：渲染成 Pressable（默认 `accessibilityRole="button"`）。 */
  onPress?: () => void;
  onLongPress?: () => void;
  /** 不可点且降透明度。 */
  disabled?: boolean;
  /** 本卡的异步动作在途：按不动、读屏报 busy，但不降透明度。 */
  loading?: boolean;
  accessibilityRole?: AccessibilityRole;
  accessibilityState?: AccessibilityState;
  style?: StyleProp<ViewStyle>;
}

export function Card({
  children,
  className,
  pad = "lg",
  radius = "card",
  selected = false,
  onPress,
  onLongPress,
  disabled = false,
  loading = false,
  accessibilityRole,
  accessibilityState,
  style,
  ...props
}: CardProps) {
  const surface = selected ? "bg-fill-strong" : "bg-surface-card";
  const cardClassName = className === undefined ? surface : `${surface} ${className}`;
  const cardStyle: StyleProp<ViewStyle> = [
    { borderRadius: cardRadius(radius), ...CARD_PADDING[pad] },
    style,
  ];

  if (onPress === undefined) {
    return (
      <View
        {...props}
        accessibilityRole={accessibilityRole}
        accessibilityState={accessibilityState}
        className={cardClassName}
        style={cardStyle}
      >
        {children}
      </View>
    );
  }

  return (
    <Pressable
      {...props}
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled || loading}
      accessibilityRole={accessibilityRole ?? "button"}
      accessibilityState={{ disabled: disabled || loading, busy: loading, ...accessibilityState }}
      className={`${cardClassName} ${disabled && !loading ? "opacity-60" : "active:opacity-60"}`}
      style={cardStyle}
    >
      {children}
    </Pressable>
  );
}
