import { useState } from "react";
import { Text, View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { defineStory } from "../../gallery-kit/story";
import { PercentSlider } from "./PercentSlider";

function Default() {
  const [value, setValue] = useState(25);
  return (
    <View className="gap-2">
      <Text className="font-mono text-label text-muted-foreground">{value}%</Text>
      <PercentSlider value={value} onChange={setValue} />
    </View>
  );
}

function Colored() {
  const colors = useThemeColors();
  const [value, setValue] = useState(75);
  return <PercentSlider value={value} onChange={setValue} color={colors.short} />;
}

export const story = defineStory({
  components: ["PercentSlider"],
  summary:
    "0–100% 拖动条（下单数量占比 / 平仓比例），带 25% 档位吸附与跨档触觉。连续数值输入用 Field。",
  cases: [
    { label: "default", Demo: Default },
    { label: "color", Demo: Colored },
  ],
});
