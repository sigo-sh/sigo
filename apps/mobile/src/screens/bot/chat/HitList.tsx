// Routine 输入消息的条件命中卡（SIGLA-1661）：逐条「kind · 币」+「observed · 阈值」，数值照抄 hits，不换算。
// SIG-248 抽出为独立卡片，统一界面按卡片插槽渲染。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { RunHit } from "@sigla/routines";

import { useHitLine } from "../conditionCopy";

export function HitList({ id, hits }: { readonly id: string; readonly hits: readonly RunHit[] }) {
  const { t } = useLingui();
  const hitLine = useHitLine();
  return (
    <View testID={`bot-hits-${id}`} className="gap-1 rounded-md bg-fill-3 px-2.5 py-2">
      <Text className="text-caption font-semibold text-foreground">{t`Conditions met at this check`}</Text>
      {hits.map((hit) => {
        const line = hitLine(hit);
        return (
          // 上下两行（标签 / 数值）：气泡按内容收缩，左右排的 flex-1 标签会被挤成 0 宽
          <View key={hit.conditionIndex} testID={`bot-hit-${id}-${String(hit.conditionIndex)}`}>
            <Text className="text-caption text-muted-foreground">{line.label}</Text>
            <Text selectable className="font-mono text-caption text-foreground">
              {line.value}
            </Text>
          </View>
        );
      })}
    </View>
  );
}
