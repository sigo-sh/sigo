// 头图：带色底图标块 + 标题 + 正文，竖向堆叠。列表空态走组合件 `ListEmpty`。
import type { ReactNode } from "react";
import { Text, View } from "react-native";

import type { ThemeColorKey } from "../../../platform/theme/palette.ts";
import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import type { IconName } from "../../foundation/iconName.ts";
import { Icon } from "../icon/Icon.tsx";

/**
 * tone 决定图标块底色与图标色：
 * - `destructive` —— 危险 / 不可逆；
 * - `success` —— 成功回执（`status-done`）；
 * - `accent` —— 说明类提示（品牌强调色）；
 * - `warning` —— 等你处理（`status-attention` 琥珀，如等待批准）；
 * - `neutral` —— 空态 / 占位（底是 `fill-3`，只铺在页面底上）。
 */
export type IconHeroTone = "success" | "destructive" | "accent" | "warning" | "neutral";

/**
 * 尺寸档：`sm` = 44 图标块 · `md` = 56 图标块（默认）· `lg` = 56 图标块 + headline 标题。
 */
export type IconHeroSize = "sm" | "md" | "lg";

const TONE_STYLE: Record<IconHeroTone, { readonly bg: string; readonly iconColor: ThemeColorKey }> =
  {
    destructive: { bg: "bg-destructive/10", iconColor: "destructive" },
    success: { bg: "bg-status-done/10", iconColor: "statusDone" },
    accent: { bg: "bg-accent/10", iconColor: "accent" },
    warning: { bg: "bg-status-attention/10", iconColor: "statusAttention" },
    neutral: { bg: "bg-fill-3", iconColor: "text3" },
  };

const SIZE_STYLE: Record<
  IconHeroSize,
  {
    readonly tile: string;
    readonly icon: number;
    readonly title: string;
    readonly tileGap: string;
    readonly bodyGap: string;
  }
> = {
  sm: {
    tile: "h-11 w-11 rounded-lg",
    icon: 22,
    title: "text-title",
    tileGap: "mb-3",
    bodyGap: "mt-1.5",
  },
  md: {
    tile: "h-14 w-14 rounded-card",
    icon: 26,
    title: "text-title",
    tileGap: "mb-3.5",
    bodyGap: "mt-1.5",
  },
  lg: {
    tile: "h-14 w-14 rounded-card",
    icon: 26,
    title: "text-headline",
    tileGap: "mb-4",
    bodyGap: "mt-2.5",
  },
};

interface IconHeroProps {
  readonly icon: IconName;
  readonly tone: IconHeroTone;
  readonly size?: IconHeroSize;
  /** 标题（读屏 header 角色）；sheet 头已有标题时可省。 */
  readonly title?: ReactNode;
  /** 标题与正文之间的标识行，原样渲染。 */
  readonly meta?: ReactNode;
  /** 正文，包在一个弱化色 `Text` 里。 */
  readonly children?: ReactNode;
  readonly align?: "center" | "start";
  readonly testID?: string;
  /** 只收布局类（外边距 / 宽度），不覆盖颜色、字号、圆角与内边距。 */
  readonly className?: string;
}

export function IconHero({
  icon,
  tone,
  size = "md",
  title,
  meta,
  children,
  align = "center",
  testID,
  className,
}: IconHeroProps) {
  const colors = useThemeColors();
  const toneStyle = TONE_STYLE[tone];
  const sizeStyle = SIZE_STYLE[size];
  const centered = align === "center";
  const textAlign = centered ? "text-center" : "";
  return (
    <View
      testID={testID}
      className={`${centered ? "items-center" : "items-start"} ${className ?? ""}`}
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        className={`items-center justify-center ${sizeStyle.tileGap} ${sizeStyle.tile} ${toneStyle.bg}`}
      >
        <Icon name={icon} size={sizeStyle.icon} color={colors[toneStyle.iconColor]} />
      </View>
      {title !== undefined && (
        <Text
          accessibilityRole="header"
          className={`font-bold text-foreground ${sizeStyle.title} ${textAlign}`}
        >
          {title}
        </Text>
      )}
      {meta !== undefined && <View className={title === undefined ? "" : "mt-3"}>{meta}</View>}
      {children !== undefined && (
        <Text
          className={`text-body font-normal leading-5 text-muted-foreground ${textAlign} ${bodyGapOf(sizeStyle.bodyGap, title !== undefined, meta !== undefined)}`}
        >
          {children}
        </Text>
      )}
    </View>
  );
}

/** 正文上边距：前面有标识行 ⇒ 与标识块拉开 12；只有标题 ⇒ 按档；正文打头 ⇒ 0。 */
function bodyGapOf(afterTitle: string, hasTitle: boolean, hasMeta: boolean): string {
  if (hasMeta) return "mt-3";
  return hasTitle ? afterTitle : "";
}
