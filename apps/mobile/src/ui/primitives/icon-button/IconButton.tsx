// 图标按钮：顶栏与工具区动作用。恒无底（按下才出现 `fill-regular`），激活态只换字色。
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import { hitSlopFor } from "../../foundation/hitTarget.ts";
import type { IconName } from "../../foundation/iconName.ts";
import { capsule } from "../../foundation/radius.ts";
import { Icon } from "../icon/Icon.tsx";

interface IconButtonBaseProps {
  onPress?: (() => void) | undefined;
  active?: boolean;
  /** 圆形边长（px），默认 40；不足 44 的触达面由 hitSlop 补。 */
  size?: number;
  badge?: boolean;
  /** 图标色档：默认 muted；strong 给主导航 / 返回键。 */
  tone?: "muted" | "strong";
  accessibilityLabel?: string | undefined;
  testID?: string | undefined;
  disabled?: boolean;
}

type IconButtonGlyphProps =
  | { name: IconName; renderIcon?: never }
  | { name?: never; renderIcon: (color: string) => ReactNode };

export type IconButtonProps = IconButtonBaseProps & IconButtonGlyphProps;

export function IconButton({
  name,
  renderIcon,
  onPress,
  active,
  size = 40,
  badge,
  tone = "muted",
  accessibilityLabel,
  testID,
  disabled = false,
}: IconButtonProps) {
  const colors = useThemeColors();
  const iconColor = disabled
    ? colors.fgSubtle
    : active === true
      ? colors.fillPrimary
      : tone === "strong"
        ? colors.fg
        : colors.fgMuted;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      testID={testID}
      accessibilityRole="button"
      accessibilityState={disabled ? { disabled: true } : undefined}
      accessibilityLabel={accessibilityLabel}
      hitSlop={hitSlopFor(size)}
      className="items-center justify-center active:bg-fill-regular"
      style={{ width: size, height: size, borderRadius: capsule(size) }}
    >
      {renderIcon === undefined ? (
        <Icon name={name} size={20} color={iconColor} />
      ) : (
        renderIcon(iconColor)
      )}
      {badge === true && (
        <View
          className="absolute h-1.5 w-1.5 rounded-full bg-fill-primary"
          style={{ top: 8, right: 9 }}
        />
      )}
    </Pressable>
  );
}
