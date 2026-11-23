// 多候选卡主体（照稿 `PredCard` 的 multi 分支）：每腿一行 = 色点 + 候选名 + 该腿 Yes 概率。
//
// 🔴 行序 = 读模型给的顺序（已按 chance 降序、**不归一化**，各行和可 ≠ 100%，见
// @sigla/prediction CONTEXT.md §不归一化）；取色用 `paletteIndex` 不用行下标。
// top-N 截断是**布局决策**、留在壳（domain 照给全量）。
import { Text, View } from "react-native";

import type { MultiOutcomeRow } from "@sigla/prediction";
import { formatChancePercent } from "@sigla/prediction/shell";

import { outcomeColor } from "../predictionPalette";

/** 卡上最多印几行候选（照稿 3 行 + "+N more"）。 */
export const MULTI_CARD_ROWS = 3;

export function MultiOutcomeLine({ row }: { row: MultiOutcomeRow }) {
  return (
    <View className="flex-row items-center gap-2.5">
      <View
        className="rounded-full"
        style={{ width: 8, height: 8, backgroundColor: outcomeColor(row.paletteIndex) }}
      />
      <Text className="min-w-0 flex-1 text-body font-semibold text-foreground" numberOfLines={1}>
        {row.title}
      </Text>
      <Text className="text-body font-bold tabular-nums text-foreground">
        {formatChancePercent(row.chance)}
      </Text>
    </View>
  );
}

export function MultiCardOutcomes({ rows }: { rows: readonly MultiOutcomeRow[] }) {
  return (
    <View className="gap-2.5">
      {rows.slice(0, MULTI_CARD_ROWS).map((row) => (
        <MultiOutcomeLine key={row.marketId} row={row} />
      ))}
    </View>
  );
}
