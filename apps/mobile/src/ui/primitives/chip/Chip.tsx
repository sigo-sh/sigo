// 自建原语 · 标签按钮（mobile-ui-kit issue 02）—— 对照 ui.jsx `Chip`：on/off 态，筛选/快捷选项用。
// 三个槽：`media`（左侧媒体，如币种 logo / 勾选框）· `leftIcon` / `rightIcon`（`Icon` 字形名 `IconName`，颜色随 on 态，
// 调用点不选色）。带 ⌄ 的筛选胶囊 = `rightIcon="chevron-down"`，别再另写一份 FilterChip。
// `variant`：`filter`（默认，小圆角 on/off 底色）· `suggestion`（聊天起手提示，卡面整圆大胶囊 + 正文档，点按即发送一句，
// SIGLA-1681 稿 `mobile-bot-chat`）。
import type { ReactNode } from "react";
import { Pressable, Text } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { verticalHitSlop } from "../../foundation/hitTarget";
import type { IconName } from "../../foundation/iconName";
import { Icon } from "../icon/Icon";

type ChipVariant = "filter" | "suggestion";

interface ChipShape {
  /** 外框（圆角 / 竖向内边距）；水平内边距按有无 media 另给。 */
  readonly box: string;
  readonly pad: string;
  readonly fill: (active: boolean) => string;
  readonly text: (active: boolean) => string;
}

// 胶囊（ADR-0203 决策 5）；filter 档约 27 高，上下补到 44 命中区
const CHIP_HIT_SLOP = verticalHitSlop(27);

const VARIANTS: Record<ChipVariant, ChipShape> = {
  filter: {
    box: "rounded-full py-1.5",
    pad: "px-3",
    fill: (active) => (active ? "bg-fill" : "bg-fill-2"),
    text: (active) =>
      `text-label font-semibold ${active ? "text-foreground" : "text-muted-foreground"}`,
  },
  suggestion: {
    box: "rounded-full py-[10px]",
    pad: "px-[14px]",
    fill: () => "bg-card",
    text: () => "text-body font-medium text-foreground",
  },
};

interface ChipProps {
  children: ReactNode;
  /** 外观：筛选胶囊（默认）/ 聊天起手提示。 */
  variant?: ChipVariant;
  on?: boolean;
  onPress?: () => void;
  testID?: string;
  /** 左侧媒体（如币种 logo、勾选框）；有媒体时左内边距收窄、媒体与文字一行排开。 */
  media?: ReactNode;
  /** 文字左侧小图标（如 Clear filters 的 ×）。 */
  leftIcon?: IconName;
  /** 文字右侧小图标（下拉筛选的 ⌄）。 */
  rightIcon?: IconName;
  /** 置灰且不可点（如该 vault 没有的区间档位）。 */
  disabled?: boolean;
  /** 在 flex 行里等分撑满（稿的 4 列等宽区间条），文字居中；默认贴内容宽。 */
  fill?: boolean;
  /**
   * 读屏语义：默认 `button`（选中态报 `selected`）；勾选型开关（Aggregate）传 `checkbox`，`on` 报成 `checked`。
   */
  role?: "button" | "checkbox";
  /** 读屏名；可见文字是「当前值」而非轴名时（下拉筛选印 `All`、轴名是 `Type`）必传，再配 `accessibilityValue`。 */
  accessibilityLabel?: string;
  /** 读屏值（下拉筛选的当前值）：RN 把 label 盖在 Pressable 上，子文本对读屏不可见。 */
  accessibilityValue?: { readonly text: string };
}

export function Chip({
  children,
  variant = "filter",
  on,
  onPress,
  testID,
  media,
  leftIcon,
  rightIcon,
  disabled,
  fill,
  role = "button",
  accessibilityLabel,
  accessibilityValue,
}: ChipProps) {
  const colors = useThemeColors();
  const active = on === true;
  const iconColor = active ? colors.foreground : colors.text3;
  const look = VARIANTS[variant];
  const shape = media === undefined ? `gap-1 ${look.pad}` : "gap-1.5 pl-1.5 pr-3";
  return (
    <Pressable
      onPress={onPress}
      testID={testID}
      disabled={disabled}
      hitSlop={CHIP_HIT_SLOP}
      accessibilityRole={role}
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={accessibilityValue}
      accessibilityState={
        role === "checkbox"
          ? { checked: active, disabled: disabled === true }
          : { selected: active, disabled: disabled === true }
      }
      className={`flex-row items-center ${look.box} ${fill === true ? "flex-1 justify-center" : "self-start"} ${shape} ${look.fill(active)} ${disabled === true ? "opacity-40" : ""}`}
    >
      {media}
      {leftIcon === undefined ? null : (
        <Icon accessible={false} name={leftIcon} size={12} color={iconColor} />
      )}
      <Text className={look.text(active)}>{children}</Text>
      {rightIcon === undefined ? null : (
        <Icon accessible={false} name={rightIcon} size={12} color={iconColor} />
      )}
    </Pressable>
  );
}
