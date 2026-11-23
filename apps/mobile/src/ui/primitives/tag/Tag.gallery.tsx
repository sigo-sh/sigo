import { View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Tag } from "./Tag";

const TONES = ["neutral", "up", "down", "accent", "warning"] as const;

function Tones() {
  return (
    <View className="flex-row flex-wrap gap-2">
      {TONES.map((tone) => (
        <Tag key={tone} tone={tone}>
          {tone}
        </Tag>
      ))}
    </View>
  );
}

export const story = defineStory({
  components: ["Tag"],
  summary: "只读小标签（杠杆倍数 / 订单类型 / 状态），不可点。可点筛选用 Chip。",
  cases: [{ label: "tone", Demo: Tones }],
});
