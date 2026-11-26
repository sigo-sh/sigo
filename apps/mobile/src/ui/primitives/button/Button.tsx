import type { ButtonVariant } from "@sigo/design-tokens";
// 按钮 —— Sigo 版 Berth `Btn`：NativeWind className，变体 / 尺寸 / 全宽 / 禁用 / loading / 左右图标。
// 词表来自 @sigo/design-tokens 的 ButtonVariant（去掉交易方向与预测结果档）；
// 纯文字档（ghost / link）不描边、不吃横向内边距，触达面由 hitSlop 补。
// mobile 另加 `accent`（品牌强调色填充 + accent-foreground），是主 CTA 的默认变体（IOS* 画板的 `--tint` 填充）。
import { Children, Fragment, isValidElement, type ReactNode } from "react";
import { Pressable, Text, View, type StyleProp, type ViewStyle } from "react-native";

import type { ThemePalette } from "../../../platform/theme/palette.ts";
import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import { BUTTON_SIZE_HEIGHT, type ButtonSize } from "../../foundation/buttonSize.ts";
import { hitSlopFor } from "../../foundation/hitTarget.ts";
import type { IconName } from "../../foundation/iconName.ts";
import { capsule } from "../../foundation/radius.ts";
import { Icon } from "../icon/Icon.tsx";
import { OnFillSpinner } from "../spinner/Spinner.tsx";

type Variant = ButtonVariant | "accent";
type Size = ButtonSize;

interface ButtonProps {
  children: ReactNode;
  onPress?: (() => void) | undefined;
  /** 按下 / 松手（长按交互用）。 */
  onPressIn?: (() => void) | undefined;
  onPressOut?: (() => void) | undefined;
  variant?: Variant;
  size?: Size;
  /** 文案左侧图标；颜色与尺寸随 variant / size，调用点不选色。loading 时让位给转圈。 */
  leftIcon?: IconName | undefined;
  /** 文案右侧图标。 */
  rightIcon?: IconName | undefined;
  full?: boolean;
  disabled?: boolean;
  /** 异步动作在途：文案前加转圈、不响应点按、读屏报 busy；底色仍保持变体本色。 */
  loading?: boolean | undefined;
  /** 只收布局类（外边距 / 对齐 / flex），颜色 / 字号 / 圆角归变体。 */
  className?: string | undefined;
  style?: StyleProp<ViewStyle>;
  testID?: string | undefined;
  accessibilityLabel?: string | undefined;
  /** 主文案下的一行小字；按钮高仍由档位钉死。 */
  sub?: string | null;
}

const VARIANT_BG = {
  accent: "bg-accent",
  primary: "bg-primary",
  secondary: "bg-fill-2",
  outline: "bg-transparent border border-border",
  ghost: "bg-transparent",
  link: "bg-transparent",
  destructive: "bg-destructive",
} satisfies Record<Variant, string>;

// 同一颗按钮里转圈、图标与文字同色：className 与 imperative token 并排写死在一张表里。
const VARIANT_FOREGROUND = {
  accent: { text: "text-accent-foreground", token: "accentForeground" },
  primary: { text: "text-primary-foreground", token: "primaryForeground" },
  secondary: { text: "text-foreground", token: "foreground" },
  outline: { text: "text-foreground", token: "foreground" },
  ghost: { text: "text-info", token: "info" },
  link: { text: "text-info", token: "info" },
  destructive: { text: "text-destructive-foreground", token: "destructiveForeground" },
} satisfies Record<Variant, { readonly text: string; readonly token: keyof ThemePalette }>;

const SIZE_PAD_X = "px-[12px]";
const TEXT_ONLY_HIT_SLOP = 8;
const SIZE_GAP: Record<Size, string> = {
  small: "gap-[4px]",
  regular: "gap-[6px]",
  large: "gap-[8px]",
};
const SIZE_ICON: Record<Size, number> = { small: 12, regular: 16, large: 18 };
const SIZE_TEXT: Record<Size, string> = {
  small: "text-label",
  regular: "text-body",
  large: "text-title",
};

function hasBoxChild(children: ReactNode): boolean {
  return Children.toArray(children).some((child) => {
    if (!isValidElement(child)) return false;
    if (child.type === View) return true;
    if (child.type === Fragment)
      return hasBoxChild((child.props as { readonly children?: ReactNode }).children);
    return false;
  });
}

function labelBlock(
  children: ReactNode,
  textClassName: string,
  sub: string | null | undefined,
  dimmed: boolean | undefined,
  variant: Variant,
): ReactNode {
  if (Children.count(children) === 0 && (sub == null || sub === "")) return null;
  const main =
    Children.count(children) === 0 ? null : hasBoxChild(children) ? (
      children
    ) : (
      <Text className={textClassName}>{children}</Text>
    );
  if (sub == null || sub === "") return main;
  const subClassName = `font-mono-medium text-caption leading-[14px] ${dimmed ? "text-disabled-text" : VARIANT_FOREGROUND[variant].text}`;
  return (
    <View className="items-center gap-[1px]">
      {main}
      <Text className={subClassName}>{sub}</Text>
    </View>
  );
}

export function Button({
  children,
  onPress,
  onPressIn,
  onPressOut,
  variant = "accent",
  size = "large",
  leftIcon,
  rightIcon,
  full,
  disabled,
  loading,
  className,
  style,
  testID,
  accessibilityLabel,
  sub,
}: ButtonProps) {
  const colors = useThemeColors();
  // loading 压过 disabled 的视觉：在途按钮保持变体本色，只是按不动。
  const dimmed = disabled && !loading;
  const inert = Boolean(disabled || loading);
  const textOnly = variant === "ghost" || variant === "link";
  const bg = dimmed ? (textOnly ? "bg-transparent" : "bg-fill-2") : VARIANT_BG[variant];
  const foreground: keyof ThemePalette = dimmed
    ? "disabledText"
    : VARIANT_FOREGROUND[variant].token;
  const iconSize = SIZE_ICON[size];
  const textClassName = `font-bold tracking-[-0.01em] ${dimmed ? "text-disabled-text" : VARIANT_FOREGROUND[variant].text} ${SIZE_TEXT[size]}`;
  const height = BUTTON_SIZE_HEIGHT[size];
  const vertical = hitSlopFor(height);
  const textSlop = Math.max(TEXT_ONLY_HIT_SLOP, vertical);
  const hitSlop = textOnly
    ? { top: textSlop, bottom: textSlop, left: textSlop, right: textSlop }
    : { top: vertical, bottom: vertical, left: 0, right: 0 };

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      disabled={inert}
      hitSlop={hitSlop}
      accessibilityState={{ disabled: inert, busy: Boolean(loading) }}
      className={`flex-row items-center justify-center ${SIZE_GAP[size]} ${bg} ${textOnly ? "" : SIZE_PAD_X} ${full ? "w-full" : ""} ${className ?? ""}`}
      style={[style, { height, borderRadius: capsule(height) }]}
    >
      {loading ? (
        <OnFillSpinner foreground={VARIANT_FOREGROUND[variant].token} />
      ) : leftIcon === undefined ? null : (
        <Icon accessible={false} name={leftIcon} size={iconSize} color={colors[foreground]} />
      )}
      {labelBlock(children, textClassName, sub, dimmed, variant)}
      {rightIcon === undefined ? null : (
        <Icon accessible={false} name={rightIcon} size={iconSize} color={colors[foreground]} />
      )}
    </Pressable>
  );
}
