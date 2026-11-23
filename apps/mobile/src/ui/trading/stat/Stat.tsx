// 交易件 · 统计格（SIGLA-1599，ADR-0185）—— 标签在上、数值在下。
// 此前 12 处各写一份：标签 caption / label 两档、数值 label / body / title / headline / display 五档，字重 semibold /
// bold / extrabold 混用，等宽数值还在 `font-mono` 上叠 `font-semibold`（family 归谁取决于 CSS 顺序）。
//
// 判据：左标签右数值的键值行 ⇒ `Row`；成组的格子由调用方排（flex-row / 2×2），格子本身只管一格。
import type { ReactNode } from "react";
import { Text, View } from "react-native";

import { toneClass } from "../../foundation/toneClass";
import { Card } from "../../primitives/card/Card";

/** 数值的语义色（ADR-0185 tone 轴子集，色取 `toneClass`）：不传 = 主文字色；`neutral` = 弱化（零值 / 无数据）。 */
export type StatTone = "long" | "short" | "neutral";

/**
 * 尺寸档（ADR-0186 阶梯，标签 / 数值）：
 * - `sm` —— caption / label：sheet 里的紧凑摘要（TP/SL 三格）；
 * - `md` —— caption / body：卡片内一排统计（预测详情统计条、outcome 详情 / 持仓行，默认）；
 * - `lg` —— label / title：有框的格子网格（Vault 详情 2×2）、概览卡的次级数字（Staking / Earn）；
 * - `xl` —— label / headline：单格就是主角的大数（推荐页三统计卡）；
 * - `2xl` —— label / display：概览页的头号数字（Vault 列表 TVL）。
 */
type StatSize = "sm" | "md" | "lg" | "xl" | "2xl";

const SIZE_STYLE: Record<
  StatSize,
  { readonly label: string; readonly value: string; readonly gap: string }
> = {
  sm: { label: "text-caption text-text-3", value: "text-label", gap: "mt-0.5" },
  md: { label: "text-caption text-text-3", value: "text-body", gap: "mt-0.5" },
  lg: { label: "text-label text-muted-foreground", value: "text-title", gap: "mt-0.5" },
  xl: { label: "text-label text-muted-foreground", value: "text-headline", gap: "mt-1.5" },
  "2xl": {
    label: "text-label text-muted-foreground",
    value: "text-display tracking-tight",
    gap: "mt-0.5",
  },
};
type StatVariant = "plain" | "card";

interface StatProps {
  readonly label: ReactNode;
  /** 已格式化的数值（含占位 `—` / 遮罩 `••••••`）。 */
  readonly value: string;
  readonly size?: StatSize;
  readonly tone?: StatTone;
  /** 等宽数字体（价格 / 金额列对齐）；默认比例字体 + tabular-nums。 */
  readonly mono?: boolean;
  /** 外观：`plain`（默认，无底）· `card`（自带卡片底、圆角与内边距：格子独立成卡时用；已在卡片里的一排统计别开）。 */
  readonly variant?: StatVariant;
  /** 对齐：`start`（默认）· `end`（行尾右对齐的一格，如持仓行尾的 Size）。 */
  readonly align?: "start" | "end";
  /** 数值右侧的附件（如 APR `Tag`）。 */
  readonly trailing?: ReactNode;
  /** 落在根节点；数值派生 `${testID}-value`。 */
  readonly testID?: string;
  /** 只收布局类（`flex-1` / `min-w-0` / 外边距）。 */
  readonly className?: string;
}

export function Stat({
  label,
  value,
  size = "md",
  tone,
  mono = false,
  variant = "plain",
  align = "start",
  trailing,
  testID,
  className,
}: StatProps) {
  const style = SIZE_STYLE[size];
  const body = (
    <>
      <Text numberOfLines={1} className={`font-medium ${style.label}`}>
        {label}
      </Text>
      <View className={`flex-row items-center gap-1.5 ${style.gap}`}>
        <Text
          testID={testID === undefined ? undefined : `${testID}-value`}
          numberOfLines={1}
          className={`shrink ${mono ? "font-mono-bold" : "font-bold tabular-nums"} ${style.value} ${toneClass(tone)}`}
        >
          {value}
        </Text>
        {trailing}
      </View>
    </>
  );
  return (
    // 不设 `accessible` 合并：iOS 上合并后子节点对 XCUITest 隐身（`-value` 取不到），且格子常住在
    // Pressable 里（Earn 健康因子），嵌套焦点会和按钮的 label / hint 抢读屏。
    variant === "card" ? (
      <Card
        testID={testID}
        pad="row"
        className={`${align === "end" ? "items-end" : ""} ${className ?? ""}`}
      >
        {body}
      </Card>
    ) : (
      <View testID={testID} className={`${align === "end" ? "items-end" : ""} ${className ?? ""}`}>
        {body}
      </View>
    )
  );
}
