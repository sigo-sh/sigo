// 自建原语 · 头图（SIGLA-1604，ADR-0185）—— 带色底图标块 + 标题 + 正文，竖向堆叠。
// 危险确认（删钱包 / 关云备份 / 移除账户）、只读 / 开启交易说明、成功回执、登录占位、占位屏 / 错误回退、
// 列表空态共用一份；此前 17 处手写：图标块 44 / 52 / 56 / 64 四种边长、圆形 / 圆角方块 / 无底裸图标混用、
// 主色 / card / well 三种底，正文行高写死 19 / 20 / 21px。
//
// 判据：图标在左、文字在右的横排状态行不是头图（如 Backup & recovery 的状态卡），别套本件；
// 列表空态走组合件 `EmptyState`（它包了本件 + 上下留白）。
import type { ReactNode } from "react";
import { Text, View } from "react-native";

import type { ThemePalette } from "../../../platform/theme/palette";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import type { IconName } from "../../foundation/iconName";
import { Icon } from "../icon/Icon";

/**
 * tone 决定图标块底色与图标色：
 * - `short` —— 危险 / 不可逆（删除、移除、关闭备份）；
 * - `long` —— 成功回执；
 * - `info` —— 说明类提示（只读账户、开启交易；ADR-0118：提示用 info，不用已改成中性的 primary）；
 * - `neutral` —— 空态 / 占位（底是 `well`：**只铺在页面底上**，dark 档与 `card` 同色，卡片里会隐形）。
 */
export type IconHeroTone = "long" | "short" | "info" | "neutral";

/**
 * 尺寸档：`sm` = 44 图标块（sheet 内）· `md` = 56 图标块（屏内 / 弹框 / 空态，默认）·
 * `lg` = 56 图标块 + headline 标题（整屏确认流程的页首）。
 */
export type IconHeroSize = "sm" | "md" | "lg";

const TONE_STYLE: Record<
  IconHeroTone,
  { readonly bg: string; readonly iconColor: keyof ThemePalette }
> = {
  short: { bg: "bg-short-wash", iconColor: "short" },
  long: { bg: "bg-long-wash", iconColor: "long" },
  info: { bg: "bg-info/10", iconColor: "info" },
  neutral: { bg: "bg-fill-3", iconColor: "text3" },
};

const SIZE_STYLE: Record<
  IconHeroSize,
  {
    readonly tile: string;
    readonly icon: number;
    readonly title: string;
    /** 图标块 → 标题的间距、标题 → 正文的间距（headline 档字大，间距同比放宽）。 */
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
  /** 标题与正文之间的标识行（地址 / 地址块），原样渲染。 */
  readonly meta?: ReactNode;
  /** 正文（字符串 / `<Trans>` / `<Plural>`），包在一个弱化色 `Text` 里。 */
  readonly children?: ReactNode;
  /** 默认居中；整屏确认流程左对齐的页首用 `start`。 */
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
      {/* 图标纯装饰，读屏跳过 */}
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
        // 正文多为多行段落：body 档 18px 行高之外放宽到 20px（ADR-0186 允许段落在调用点加 leading-*）
        <Text
          className={`font-normal text-body leading-5 text-muted-foreground ${textAlign} ${bodyGapOf(sizeStyle.bodyGap, title !== undefined, meta !== undefined)}`}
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
