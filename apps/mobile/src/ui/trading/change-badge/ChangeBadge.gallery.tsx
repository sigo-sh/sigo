import { Text, View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Card } from "../../primitives/card/Card";
import { ChangeBadge, type ChangeBadgeTone } from "./ChangeBadge";

const ROWS: readonly { sym: string; tone: ChangeBadgeTone; text: string }[] = [
  { sym: "BTC", tone: "long", text: "+2.31%" },
  { sym: "ETH", tone: "short", text: "-0.84%" },
  { sym: "HYPE", tone: "long", text: "+112.40%" },
  { sym: "PURR", tone: "neutral", text: "—" },
];

function Tones() {
  return (
    <View className="flex-row gap-2">
      <ChangeBadge tone="long" text="+2.31%" />
      <ChangeBadge tone="short" text="-0.84%" />
      <ChangeBadge tone="neutral" text="0.00%" />
    </View>
  );
}

function ListColumn() {
  return (
    <Card className="gap-3">
      {ROWS.map((row) => (
        <View key={row.sym} className="flex-row items-center justify-between">
          <Text className="text-title font-bold text-foreground">{row.sym}</Text>
          <ChangeBadge tone={row.tone} text={row.text} />
        </View>
      ))}
    </Card>
  );
}

export const story = defineStory({
  components: ["ChangeBadge"],
  summary:
    "行情列表行尾的涨跌幅徽标：涨跌淡底 + 同色等宽粗体，min 宽让一列徽标对齐。只着色不套底的涨跌文字（行情头、持仓行、账户盈亏）不用它；状态 / 分类标签用 Tag。",
  cases: [
    { label: "tone long / short / neutral", Demo: Tones },
    { label: "list column (mixed width)", Demo: ListColumn },
  ],
});
