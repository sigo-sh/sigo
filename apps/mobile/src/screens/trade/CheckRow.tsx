// 票据与持仓面共用的勾选行。纯视觉——状态、互斥与过滤语义全在各自调用点（下单侧归
// order-ticket 的 exclusiveInvariants，持仓侧是面板的视图态）。
// 消费点：order-form（只减仓 / TWAP 随机化 / 随单 TP·SL）+ positions（只看当前市场）。
// 被 ≥2 个面消费 ⇒ 按落点判据第 2 条住区块根，不得搬回任何一个面（SIGLA-774）。
import { Pressable, Text } from "react-native";

import { Checkbox } from "../../ui";

export function CheckRow({
  on,
  label,
  onToggle,
  testID,
}: {
  on: boolean;
  label: string;
  onToggle: () => void;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      onPress={onToggle}
      className="flex-row items-center gap-[8px]"
    >
      <Checkbox checked={on} size="sm" />
      {/* 稿勾选行：间距 8px；SANS 12 / `T.text2`。 */}
      <Text className="font-normal text-label text-muted-foreground">{label}</Text>
    </Pressable>
  );
}
