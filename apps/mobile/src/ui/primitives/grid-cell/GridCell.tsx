// 卡内数值网格单元格（3 列）：label 12 sans / value 12 mono semibold。
// onPress 给了 → 整格即热区；align="right" → 第三列贴卡片右缘。
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";

import { toneClass, type TextTone } from "../../foundation/toneClass.ts";

/** 值文本的语义色：不传 = 主文字色；`neutral` = 三级弱化色（零值 / 无数据）。 */
export type GridCellTone = TextTone;

interface GridCellProps {
  readonly label: string;
  readonly labelTrailing?: ReactNode;
  readonly value?: string;
  /** 值本体的复合展示，给了就顶替 `value` 的纯文本渲染。 */
  readonly valueNode?: ReactNode;
  readonly tone?: GridCellTone;
  readonly trailing?: ReactNode;
  readonly align?: "left" | "right";
  /** 整格点击；不给则为纯展示格。 */
  readonly onPress?: () => void;
  readonly accessibilityLabel?: string;
  readonly testID?: string;
}

export function GridCell({
  label,
  labelTrailing,
  value,
  valueNode,
  tone,
  trailing,
  align = "left",
  onPress,
  accessibilityLabel,
  testID,
}: GridCellProps) {
  const right = align === "right";
  const className = `w-1/3 py-1 ${right ? "items-end pl-2" : "pr-2"}`;
  const body = (
    <>
      <View className={`flex-row items-center gap-1 ${right ? "justify-end" : ""}`}>
        <Text className="text-label font-normal text-fg-subtle">{label}</Text>
        {labelTrailing}
      </View>
      <View className={`mt-px flex-row items-center gap-1 ${right ? "justify-end" : ""}`}>
        {valueNode ?? (
          <Text className={`shrink text-label font-mono-semibold ${toneClass(tone)}`}>{value}</Text>
        )}
        {trailing}
      </View>
    </>
  );
  if (onPress) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        onPress={onPress}
        testID={testID}
        className={`${className} active:opacity-60`}
      >
        {body}
      </Pressable>
    );
  }
  return (
    <View className={className} testID={testID}>
      {body}
    </View>
  );
}
