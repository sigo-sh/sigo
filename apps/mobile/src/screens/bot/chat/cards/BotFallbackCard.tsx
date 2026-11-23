// 兜底卡（SIGLA-1821，ADR-0221 §6）：本版壳不认识的卡片 kind（服务端 kind 只做加法，旧包会遇到新 kind），或已知 kind 解码
// 失败。只显示出卡的 tool 人话名 + 一句说明，不可点、不猜内容、不渲染任何字段——线程照常显示、不崩。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Icon } from "../../../../ui";
import { useResearchToolLabel } from "../chatCopy";
import { threadCardKey, type UnknownThreadCard } from "../threadCards";

export function BotFallbackCard({ card }: { card: UnknownThreadCard }) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const toolLabel = useResearchToolLabel();
  return (
    <View
      testID={`bot-card-${threadCardKey(card)}`}
      className="flex-row items-center gap-[10px] rounded-card bg-card px-[14px] py-[12px]"
    >
      <Icon name="information-circle-outline" size={18} color={colors.text3} />
      <View className="min-w-0 flex-1">
        <Text className="text-body font-bold text-foreground" numberOfLines={1}>
          {toolLabel(card.tool)}
        </Text>
        <Text className="text-label text-text-3">
          {t`This card can't be shown in this version of Sigla.`}
        </Text>
      </View>
    </View>
  );
}
