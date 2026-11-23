import { View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { defineStory } from "../../gallery-kit/story";
import { Sparkline } from "./Sparkline";

const VALUES = [3, 4, 3.5, 5, 4.8, 6, 5.5, 7];

function Default() {
  const colors = useThemeColors();
  return (
    <View className="flex-row items-center gap-4">
      <Sparkline values={VALUES} color={colors.long} width={64} height={24} />
      <Sparkline values={[...VALUES].reverse()} color={colors.short} width={64} height={24} />
      <Sparkline values={[5, 5, 5]} color={colors.mutedForeground} width={64} height={24} />
    </View>
  );
}

export const story = defineStory({
  components: ["Sparkline"],
  summary: "定宽定高的迷你走势折线（市场列表行）。要面积 / 自适应宽用 AreaCurve。",
  cases: [{ label: "long · short · flat", Demo: Default }],
});
