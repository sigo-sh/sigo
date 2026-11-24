// 键值行：label 左、value 右。标签在上数值在下的统计格走 `Stat`。
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import { toneClass, type TextTone } from "../../foundation/toneClass.ts";
import { Icon } from "../icon/Icon.tsx";

/** 数值的语义色：不传 = 前景色；`neutral` = 三级弱化色（无值 / 恒弱化 / 不可用）。 */
export type RowTone = TextTone;

/**
 * 尺寸档（字号 + 行距一起定）：
 * - `xs` —— label 字号、无行距：列表卡片里由 gap 堆起来的紧凑键值，数值单行截断；
 * - `sm` —— body、上下 5px：确认弹窗那类长摘要；
 * - `md` —— body、上下 9px：默认，表单摘要 / 详情 sheet；
 * - `lg` —— body、上下 14px：独立成列表的行。
 */
export type RowSize = "xs" | "sm" | "md" | "lg";

const SIZE_STYLE: Record<RowSize, { readonly row: string; readonly text: string }> = {
  xs: { row: "items-baseline", text: "text-label" },
  sm: { row: "items-center py-[5px]", text: "text-body" },
  md: { row: "items-center py-[9px]", text: "text-body" },
  lg: { row: "items-center py-3.5", text: "text-body" },
};

interface RowProps {
  readonly label: ReactNode;
  /** 已格式化的数值；可以是节点。不给 = 纯跳转行（配 `chevron` + `onPress`）。 */
  readonly value?: ReactNode;
  readonly size?: RowSize;
  readonly tone?: RowTone;
  /** 数值用 mono，默认 true；非数字内容传 false 换比例字体 + tabular-nums。 */
  readonly mono?: boolean;
  /** 数值后的次要补充（如单位 / 折算），灰显。 */
  readonly sub?: ReactNode;
  /** 行顶 hair 分隔线：逐行分隔的列表里除首行外都开。 */
  readonly divider?: boolean;
  /** 左右 14px 内边距：行直接放在 `Card pad="none"` 里、要与卡缘留白时开。 */
  readonly inset?: boolean;
  /** 数值后的附件槽（读中骨架条 / 复制钮等非文字节点）。 */
  readonly trailing?: ReactNode;
  /** 数值后的右箭头（跳转行）。 */
  readonly chevron?: boolean;
  /** 整行可点。给了则 `testID` 落在整行按钮上，数值派生 `${testID}-value`。 */
  readonly onPress?: () => void;
  /**
   * 测试锚点：默认落在数值节点上；给了 `onPress` 时落在整行按钮上，数值改挂 `${testID}-value`。
   */
  readonly testID?: string;
  readonly subTestID?: string;
  /** 整行按钮的读屏名（与 `onPress` 一起用）。 */
  readonly accessibilityLabel?: string;
  /** 数值的读屏名：颜色承载了语义时补念出来。 */
  readonly valueAccessibilityLabel?: string;
  /** 标签可点时的 a11y hint。 */
  readonly infoHint?: string;
  /** 只有标签可点：标签带下划线 + ⓘ。 */
  readonly onLabelPress?: () => void;
  readonly labelAccessibilityLabel?: string;
  readonly labelTestID?: string;
  /** 只收布局类（外边距 / flex）。 */
  readonly className?: string;
}

export function Row({
  label,
  value,
  size = "md",
  tone,
  mono = true,
  sub,
  divider = false,
  inset = false,
  trailing,
  chevron = false,
  onPress,
  testID,
  subTestID,
  accessibilityLabel,
  valueAccessibilityLabel,
  infoHint,
  onLabelPress,
  labelAccessibilityLabel,
  labelTestID,
  className,
}: RowProps) {
  const colors = useThemeColors();
  const style = SIZE_STYLE[size];
  const pressable = onPress !== undefined;
  const valueTestID = pressable && testID !== undefined ? `${testID}-value` : testID;
  const rowClassName = `flex-row justify-between gap-3 ${style.row}${inset ? " px-3.5" : ""}${divider ? " border-t border-hair" : ""} ${className ?? ""}`;

  const labelText = (
    <Text
      className={`shrink-0 font-medium text-muted-foreground ${style.text}${onLabelPress === undefined ? "" : " underline"}`}
    >
      {label}
    </Text>
  );
  const valueText =
    value === undefined ? null : (
      <Text
        testID={valueTestID}
        accessibilityLabel={valueAccessibilityLabel}
        numberOfLines={size === "xs" ? 1 : undefined}
        className={`shrink text-right ${style.text} ${mono ? "font-mono-semibold" : "font-semibold tabular-nums"} ${toneClass(tone)}`}
      >
        {sub == null
          ? value
          : [
              value,
              <Text key="sub" testID={subTestID} className="font-normal text-text-3">
                {" "}
                {sub}
              </Text>,
            ]}
      </Text>
    );

  const content = (
    <>
      {onLabelPress === undefined ? (
        labelText
      ) : (
        <Pressable
          testID={labelTestID}
          accessibilityRole="button"
          accessibilityLabel={
            labelAccessibilityLabel ?? (typeof label === "string" ? label : undefined)
          }
          accessibilityHint={infoHint}
          onPress={onLabelPress}
          hitSlop={8}
          className="shrink-0 flex-row items-center gap-0.5"
        >
          {labelText}
          <Icon
            name="information-circle-outline"
            size={12}
            color={colors.mutedForeground}
            accessible={false}
          />
        </Pressable>
      )}
      {trailing === undefined && !chevron ? (
        valueText
      ) : (
        <View className="shrink flex-row items-center gap-1.5">
          {valueText}
          {trailing}
          {chevron && <Icon name="chevron-forward" size={16} color={colors.text3} />}
        </View>
      )}
    </>
  );

  if (pressable) {
    return (
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        onPress={onPress}
        className={`${rowClassName} active:opacity-60`}
      >
        {content}
      </Pressable>
    );
  }
  return <View className={rowClassName}>{content}</View>;
}
