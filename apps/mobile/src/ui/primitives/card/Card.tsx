// 自建原语 · 卡片填充面（mobile-ui-kit issue 01）—— 对照 ui.jsx `Card`：圆角 + 可配 padding。
// 整卡可点（首页行情卡 / 账户行 / 选项卡）传 `onPress`，渲染成 Pressable，按下降透明度；别再手写
// `<Pressable className="rounded-card bg-card …">`。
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

import { iosMetrics } from "../../../platform/theme/shape.generated";
import { RAD } from "../../foundation/radius";

/**
 * 内边距档（ADR-0185 决策 4：尺寸只给枚举，不收数值；`className` 不得覆盖内边距）。
 * `none` 给自带内边距的行列表（`Row inset` / `SettingsGroup`）；`row` 给整卡即一行的列表卡（账户行 / 选项卡 / 说明条）。
 */
const CARD_PADDING = {
  none: { padding: 0 },
  sm: { padding: 12 },
  md: { padding: 14 },
  lg: { padding: 16 },
  xl: { padding: 20 },
  row: { paddingHorizontal: 14, paddingVertical: 12 },
} as const satisfies Record<string, ViewStyle>;
export type CardPadding = keyof typeof CARD_PADDING;

/**
 * iOS inset grouped 分区圆角（iOS 26.5 / 27.0 模拟器实测 26，FINDINGS §7，ADR-0203 决策 5）。
 * 只给 iOS——Android 维持现行 `RAD.card`（ADR-0203 决策 9），且 `RAD` 两壳与 canvas 共用，不为 iOS 加档。
 */
const IOS_INSET_GROUPED_RADIUS = iosMetrics["grouped-radius"];

/** 圆角档：`RAD` 具名档，或 `grouped`（设置分组卡，按平台取值）。 */
export type CardRadius = keyof typeof RAD | "grouped";

function cardRadius(radius: CardRadius): number {
  if (radius !== "grouped") return RAD[radius];
  return Platform.OS === "ios" ? IOS_INSET_GROUPED_RADIUS : RAD.card;
}

interface CardProps extends Omit<ViewProps, "children" | "style"> {
  children: ReactNode;
  /** 🔒 只收布局类（flex / gap / 外边距 / 尺寸 / overflow），底色、圆角、内边距归本原语。 */
  className?: string;
  /** 内边距档，默认 `lg`（16，稿 `Card`）。 */
  pad?: CardPadding;
  /**
   * 圆角档（`RAD` 具名档，不收数值）。默认 `"card"`（稿 `Card` 14）；sheet 级大容器取 `"sheet"`；
   * 设置分组卡取 `"grouped"`（iOS 26 / Android 14）。
   */
  radius?: CardRadius;
  /** 选中态（当前账户 / 已选选项）：底色抬到 `fill`。读屏选中态由调用点经 `accessibilityState` 给。 */
  selected?: boolean;
  /** 整卡可点：渲染成 Pressable（默认 `accessibilityRole="button"`，单选列表传 `"radio"`）。 */
  onPress?: () => void;
  /** 长按（如账户行长按复制地址）；只在 `onPress` 给了的可点卡上生效。 */
  onLongPress?: () => void;
  /** 不可点且降透明度（如另一行切换在途时的其余行）。 */
  disabled?: boolean;
  /** 本卡的异步动作在途：按不动、读屏报 busy，但不降透明度（「正在做」≠「做不了」，同 `Button`）；转圈由卡内容自己放。 */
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
  const surface = selected ? "bg-fill" : "bg-card";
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
