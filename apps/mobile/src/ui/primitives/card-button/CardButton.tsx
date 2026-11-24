// 卡内动作按钮：fill-2 填充、700 字重、次要文字色；`tone="destructive"` 为破坏性动作红字。
// 两档 `size`：md = 卡底满宽动作行（放在 flex-row 容器里均分宽）· sm = 卡头小按钮。
import { Pressable, Text } from "react-native";

import type { ThemePalette } from "../../../platform/theme/palette.ts";
import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import { BUTTON_SIZE_HEIGHT } from "../../foundation/buttonSize.ts";
import { verticalHitSlop } from "../../foundation/hitTarget.ts";
import type { IconName } from "../../foundation/iconName.ts";
import { capsuleShape } from "../../foundation/radius.ts";
import { Icon } from "../icon/Icon.tsx";
import { OnFillSpinner } from "../spinner/Spinner.tsx";

export type CardButtonSize = "md" | "sm";
/** 不传 = 次要文字色；`destructive` = 删除 / 终止类动作。 */
export type CardButtonTone = "destructive";

interface CardButtonProps {
  /** 可见文案；在途进度直接写进来。 */
  readonly label: string;
  /** 文案左侧 16px 图标，颜色跟 tone。 */
  readonly icon?: IconName;
  readonly onPress: () => void;
  readonly size?: CardButtonSize;
  readonly tone?: CardButtonTone;
  readonly disabled?: boolean;
  /** 异步动作在途：文案前加一颗转圈、按不动、读屏报 busy。 */
  readonly loading?: boolean;
  readonly testID?: string;
  /** 读屏名 ≠ 可见文案时才传。 */
  readonly accessibilityLabel?: string;
}

const SIZE_BOX: Record<CardButtonSize, string> = {
  md: "flex-1",
  sm: "px-[12px]",
};
const SHAPE = capsuleShape(BUTTON_SIZE_HEIGHT.regular);
const HIT_SLOP = verticalHitSlop(SHAPE.height);

interface Foreground {
  readonly text: string;
  readonly spinner: keyof ThemePalette;
}
const DEFAULT_FOREGROUND: Foreground = {
  text: "text-muted-foreground",
  spinner: "mutedForeground",
};
const TONE_FOREGROUND: Record<CardButtonTone, Foreground> = {
  destructive: { text: "text-destructive", spinner: "destructive" },
};

export function CardButton({
  label,
  icon,
  onPress,
  size = "md",
  tone,
  disabled = false,
  loading = false,
  testID,
  accessibilityLabel,
}: CardButtonProps) {
  const colors = useThemeColors();
  const dimmed = disabled && !loading;
  const inert = disabled || loading;
  const foreground = tone === undefined ? DEFAULT_FOREGROUND : TONE_FOREGROUND[tone];
  const iconColor = dimmed
    ? colors.disabledText
    : tone === "destructive"
      ? colors.destructive
      : colors.mutedForeground;

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: inert, busy: loading }}
      onPress={onPress}
      disabled={inert}
      className={`flex-row items-center justify-center gap-[6px] bg-fill-2 ${SIZE_BOX[size]}`}
      hitSlop={HIT_SLOP}
      style={SHAPE}
    >
      {loading ? <OnFillSpinner foreground={foreground.spinner} /> : null}
      {icon !== undefined && !loading ? (
        <Icon accessible={false} name={icon} size={16} color={iconColor} />
      ) : null}
      <Text
        className={`text-body font-bold ${dimmed ? "text-disabled-text" : foreground.text}`}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
}
