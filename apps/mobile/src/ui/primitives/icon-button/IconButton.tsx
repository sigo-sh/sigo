// 自建原语 · 图标按钮（mobile-ui-kit issue 02）—— 对照 ui.jsx `IconBtn`：尺寸/激活态/红点 badge。
// 顶栏与工具区动作用。图标走 `Icon` 单门（iOS SF Symbols · Android Ionicons，ADR-0203 决策 8）。
//
// **恒无底**：稿的 IconBtn 是 `background: "transparent"` 恒定，激活态只把字色换成 `--primary`。
// 别再给它加常驻底 —— 白画布下那块灰底是与稿差最远的一处。
// 稿里确实带底的图标是**另一类**（portfolio 动作图标的 upDim 底座、搜索框/chip 的容器底），
// 那些不走本原语，别顺手一起铲。
// 按下期的底是平台补充：RN Pressable 默认零反馈，纯图标按钮会像点了没反应；`active:` 前缀
// 只在手指按住时出现，静态形态仍与稿逐字一致。
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { hitSlopFor } from "../../foundation/hitTarget";
import type { IconName } from "../../foundation/iconName";
import { capsule } from "../../foundation/radius";
import { Icon } from "../icon/Icon";

interface IconButtonBaseProps {
  onPress?: () => void;
  active?: boolean;
  /** 圆形边长（px），默认 40。形状恒为圆（capsule，ADR-0203 决策 5）；不足 44 的触达面由 hitSlop 补到 44。 */
  size?: number;
  /** 右上角小红点（accent 色），表未读/有更新。 */
  badge?: boolean;
  /**
   * 图标色档。默认 `"muted"`（`mutedForeground`）—— 稿里顶栏动作图标（star / 搜索 / 通知 / 扫码…）全是这一档。
   * `"strong"`（`foreground`）给稿里显式写了 `color: T.text` 的主导航图标：chart 与通用 Header 的 back，
   * 与同屏 star 等 muted 动作故意区分。
   * `active` 优先：激活态恒 `--primary`，不受本档影响。
   */
  tone?: "muted" | "strong";
  /** 读屏可访问名称——纯图标按钮无文本，缺它读屏用户找不到这颗按钮。 */
  accessibilityLabel?: string;
  testID?: string;
  /** 置灰：不响应点按，字色降到 text3（如无数据的导出钮）。 */
  disabled?: boolean;
}

/**
 * 字形二选一：`IconName`（`Icon` 单门），或自绘逃生门。
 * 逃生门给稿里图标表没有的那几个字形（candles / 百分号 / 机器人，自绘件见 `NavIcons.tsx`）——
 * 尺寸 / 触达面 / 按下反馈 / badge 仍归本原语，回调只收算好的图标色（active 与 tone 已裁决），
 * 自绘件不要自己再判色。
 */
type IconButtonGlyphProps =
  | { name: IconName; renderIcon?: never }
  | { name?: never; renderIcon: (color: string) => ReactNode };

type IconButtonProps = IconButtonBaseProps & IconButtonGlyphProps;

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
    ? colors.text3
    : active === true
      ? colors.primary
      : tone === "strong"
        ? colors.foreground
        : colors.mutedForeground;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      testID={testID}
      accessibilityRole="button"
      accessibilityState={disabled ? { disabled: true } : undefined}
      accessibilityLabel={accessibilityLabel}
      hitSlop={hitSlopFor(size)}
      className="items-center justify-center active:bg-fill-2"
      style={{ width: size, height: size, borderRadius: capsule(size) }}
    >
      {renderIcon === undefined ? (
        <Icon name={name} size={20} color={iconColor} />
      ) : (
        renderIcon(iconColor)
      )}
      {badge === true && (
        <View
          className="bg-primary absolute h-1.5 w-1.5 rounded-full"
          style={{ top: 8, right: 9 }}
        />
      )}
    </Pressable>
  );
}
