import { View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { defineStory } from "../../gallery-kit/story";
import { TradeIcon } from "./NavIcons";

function Default() {
  const colors = useThemeColors();
  return (
    <View className="flex-row items-center gap-4">
      <TradeIcon color={colors.mutedForeground} size={20} />
      <TradeIcon color={colors.foreground} size={24} />
      <TradeIcon color={colors.primary} size={24} focused />
    </View>
  );
}

export const story = defineStory({
  components: ["TradeIcon"],
  summary:
    "Ionicons 没有的自绘「交易」字形（与底部导航同一份 path），经 IconButton 的 renderIcon 使用。",
  cases: [{ label: "color · size · focused", Demo: Default }],
});
