// 自建原语 · 卡内动作按钮（SIGLA-1597，ADR-0185）—— 对照设计稿 `screen-positions.jsx` 的 `CardBtn` / `SmallBtn`：
// fill-2 填充、700 字重、次要文字色，`tone="short"` 为平仓 / 撤单 / 终止类红字。持仓 / 挂单 / TWAP / Chase /
// vault 卡共用；SIGLA-1597 前住 `screens/trade/positions/cardPrimitives`，已被跨域 import，故上提进 ui。
// 两档 `size`（原 `CardSmallButton` 并入 `sm` 档，不留第二个组件），高度同为 iOS regular 34.33、胶囊（ADR-0203 决策 5，
// 旧 40 / 32 按映射表都落 regular），两档只差排布：
//   md = 卡底满宽动作行（`flex-1` 与同行兄弟均分宽，必须放在 flex-row 容器里，见 SIGLA-1563）
//   sm = 卡头小按钮（横向 12 内距、按内容宽）
// 与 `Button` 的区别：卡内动作恒为 fill-2 面 + 次要文字色（`Button` 的 secondary 变体是主文字色），且 md 档自带撑宽。
import { Pressable, Text } from "react-native";

import type { ThemePalette } from "../../../platform/theme/palette";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { BUTTON_SIZE_HEIGHT } from "../../foundation/buttonSize";
import { verticalHitSlop } from "../../foundation/hitTarget";
import type { IconName } from "../../foundation/iconName";
import { capsuleShape } from "../../foundation/radius";
import { Icon } from "../icon/Icon";
import { OnFillSpinner } from "../spinner/Spinner";

export type CardButtonSize = "md" | "sm";
/** 不传 = 次要文字色（常规卡内动作）；`short` = 平仓 / 撤单 / 终止类跌色。 */
export type CardButtonTone = "short";

interface CardButtonProps {
  /** 可见文案；在途进度（如 `Canceling…`）直接写进来。 */
  readonly label: string;
  /** 文案左侧 16px 图标，颜色跟 tone（默认 muted，short 跟跌色，disabled 跟 disabledText）。 */
  readonly icon?: IconName;
  readonly onPress: () => void;
  readonly size?: CardButtonSize;
  readonly tone?: CardButtonTone;
  readonly disabled?: boolean;
  /** 异步动作在途（ADR-0185 决策 4）：文案前加一颗转圈、按不动、读屏报 busy；保持 tone 本色。 */
  readonly loading?: boolean;
  readonly testID?: string;
  /** 读屏名 ≠ 可见文案时才传（默认读 `label`）。 */
  readonly accessibilityLabel?: string;
}

// 🔒 一律写任意值 px，不用 `h-10` / `px-3` 这类 rem 刻度：`inlineRem = 14` 下 rem 类只有稿值的 0.875（ADR-0121）。
const SIZE_BOX: Record<CardButtonSize, string> = {
  md: "flex-1",
  sm: "px-[12px]",
};
const SHAPE = capsuleShape(BUTTON_SIZE_HEIGHT.regular);
// 高 34.33 < 44：上下补足命中区
const HIT_SLOP = verticalHitSlop(SHAPE.height);
// 文字 className + 在途转圈取的同一 token，并排写在一张表里：同一颗按钮里转圈与文字同色。
interface Foreground {
  readonly text: string;
  readonly spinner: keyof ThemePalette;
}
const DEFAULT_FOREGROUND: Foreground = {
  text: "text-muted-foreground",
  spinner: "mutedForeground",
};
const TONE_FOREGROUND: Record<CardButtonTone, Foreground> = {
  short: { text: "text-short", spinner: "short" },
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
  // disabled 只换字色、底仍是 fill-2（本就是中性面）：老写法整颗 `opacity-40` 连字一起降，
  // 前景对比塌到 1.7:1（SIGLA-548 ③ 已在 `Button` 废除，这里同口径）。loading 压过 disabled 的视觉。
  const colors = useThemeColors();
  const dimmed = disabled && !loading;
  const inert = disabled || loading;
  const foreground = tone === undefined ? DEFAULT_FOREGROUND : TONE_FOREGROUND[tone];
  const iconColor = dimmed
    ? colors.disabledText
    : tone === "short"
      ? colors.short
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
