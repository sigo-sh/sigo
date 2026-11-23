// 自建原语 · 卡内数值网格单元格（SIGLA-1597，ADR-0185）—— 3 列（w-1/3）；排版对齐设计稿 `screen-positions.jsx`：
// label 12 sans / value 12 mono semibold。持仓 / 挂单 / TWAP / Chase / vault 卡共用；SIGLA-1597 前住
// `screens/trade/positions/cardPrimitives`，已被跨域 import，故上提进 ui。
// labelTrailing 承载 label 尾随图标（持仓卡 Size 的单位切换 ⇄、Margin 的 ⊕）；trailing 承载值尾随节点（挂单卡 View 等）。
// onPress 给了 → 整格即热区（设计稿 Size / Margin 格整格可点）。
// align="right" → 第 3 列贴卡片右缘（标签/值/trailing 一起靠右，去掉右内距）；照设计稿两卡第 3 列均右对齐。
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";

import { toneClass } from "../../foundation/toneClass";

/**
 * 值文本的语义色（ADR-0185 tone 轴子集）：不传 = 主文字色；`long` / `short` = 涨跌色（方向、强平价、带符号盈亏）；
 * `neutral` = 三级弱化色（零值 / 无数据 / 未触发这类「没有可读数」的占位值）。
 */
export type GridCellTone = "long" | "short" | "neutral";

interface GridCellProps {
  readonly label: string;
  readonly labelTrailing?: ReactNode;
  readonly value?: string;
  /** 值本体的复合展示（如 TP/SL 双色拼接），给了就顶替 `value` 的纯文本渲染。 */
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
        <Text className="font-normal text-label text-text-3">{label}</Text>
        {labelTrailing}
      </View>
      <View className={`mt-px flex-row items-center gap-1 ${right ? "justify-end" : ""}`}>
        {valueNode ?? (
          // `shrink`：有 trailing 时值文本必须能让位，否则长数值会把 trailing 顶出
          // w-1/3 的格外——iOS 上超出父视图边界的子视图收不到点击，尾随入口会变成点不动的假入口。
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
