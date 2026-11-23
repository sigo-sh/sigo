// 订单类型触发行（SIGLA-594 / ADR-0117）—— perps 与 spot 共用的**纯呈现件**：
// 左信息图标 + 居中标题 + chevron，摆位与度量逐字取自设计稿 `screen-trade.jsx` L768。
// 它不认识任何 order ticket：状态与 intent 由各自的绑定层注入（形态同 SIGLA-589 的 TradeMarketHeader）。
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Icon } from "../../ui";

export function OrderTypeTrigger({
  label,
  onPress,
  testID,
}: {
  readonly label: ReactNode;
  readonly onPress: () => void;
  readonly testID: string;
}) {
  const colors = useThemeColors();
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      className="flex-row items-center justify-between rounded-md bg-fill-2 px-3 py-3"
    >
      <Icon name="information-circle-outline" size={15} color={colors.text3} />
      <View className="flex-1 items-center">
        <Text className="text-body font-bold text-foreground">{label}</Text>
      </View>
      <Icon name="chevron-down" size={15} color={colors.mutedForeground} />
    </Pressable>
  );
}
