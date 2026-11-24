// 统计格：标签在上、数值在下。成组的格子由调用方排版；格子本身只管一格。
import type { ReactNode } from "react";
import { Text, View } from "react-native";

import { toneClass, type TextTone } from "../../foundation/toneClass.ts";
import { Card } from "../card/Card.tsx";

/** 数值的语义色：不传 = 主文字色；`neutral` = 弱化（零值 / 无数据）。 */
export type StatTone = TextTone;

/**
 * 尺寸档（标签 / 数值）：
 * - `sm` —— caption / label：sheet 里的紧凑摘要；
 * - `md` —— caption / body：卡片内一排统计（默认）；
 * - `lg` —— label / title：有框的格子网格；
 * - `xl` —— label / headline：单格就是主角的大数；
 * - `2xl` —— label / display：页面头号数字。
 */
export type StatSize = "sm" | "md" | "lg" | "xl" | "2xl";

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
export type StatVariant = "plain" | "card";

interface StatProps {
  readonly label: ReactNode;
  /** 已格式化的数值（含占位 `—` / 遮罩 `••••••`）。 */
  readonly value: string;
  readonly size?: StatSize;
  readonly tone?: StatTone;
  /** 等宽数字体；默认比例字体 + tabular-nums。 */
  readonly mono?: boolean;
  /** `plain`（默认，无底）· `card`（自带卡片底；已在卡片里的统计别开）。 */
  readonly variant?: StatVariant;
  readonly align?: "start" | "end";
  /** 数值右侧的附件（如状态 `Tag`）。 */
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
  return variant === "card" ? (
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
  );
}
