// 下单票据数量框的**单位切换键**（ADR-0136 决策 5）—— 装在盒式框的右槽里。
//
// 它的上一代宿主 `TicketQuantityField` 已删除：± 与居中 label 都没了之后那件只剩「盒式件 + 一颗
// 单位键」，是空壳。留下的只有这颗键本身——perps 与 spot 两个消费点各自把它塞进 `Field`
// 的 `right` 槽，档位集（合约三档含 Margin / 现货两档）仍由各自绑定层裁决，本件只画当前档标签。
//
// 形态照稿 `screen-trade.jsx:1379-1404`：无填充、12/700 前景色 + 11px chevron。
import { Pressable, Text } from "react-native";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Icon } from "../../ui";

export function TicketUnitButton({
  unitLabel,
  onPress,
  testID,
}: {
  readonly unitLabel: string;
  readonly onPress: () => void;
  readonly testID: string;
}) {
  const colors = useThemeColors();
  return (
    <Pressable testID={testID} onPress={onPress} className="flex-row items-center gap-0.5 py-1.5">
      <Text className="text-label font-bold text-foreground">{unitLabel}</Text>
      <Icon name="chevron-down" size={11} color={colors.foreground} />
    </Pressable>
  );
}
