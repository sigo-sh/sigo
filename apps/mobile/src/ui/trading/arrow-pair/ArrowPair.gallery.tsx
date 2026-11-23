import { Text, View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import {
  COLOR_PREFERENCES,
  resolveFillTones,
  UP_TONES,
} from "../../../platform/trade-settings/galleryFixtures";
import { defineStory } from "../../gallery-kit/story";
import { ArrowPair } from "./ArrowPair";

function Sizes() {
  const colors = useThemeColors();
  return (
    <View className="flex-row items-center gap-4">
      {[14, 18, 24].map((size) => (
        <ArrowPair key={size} up={colors.long} down={colors.short} size={size} />
      ))}
    </View>
  );
}

/** 全部配色档 × 方向：Colors 屏 Direction 选项实际会出现的组合。 */
function Palettes() {
  return (
    <View className="gap-2">
      {COLOR_PREFERENCES.flatMap((preference) =>
        UP_TONES.map((tone) => {
          const fill = resolveFillTones(preference, tone);
          return (
            <View key={`${preference}-${tone}`} className="flex-row items-center gap-3">
              <ArrowPair up={fill.long} down={fill.short} />
              <Text className="text-label text-muted-foreground">
                {preference} · up {tone}
              </Text>
            </View>
          );
        }),
      )}
    </View>
  );
}

export const story = defineStory({
  components: ["ArrowPair"],
  summary:
    "涨跌方向箭头对：一眼看出「涨用什么色、跌用什么色」（Preferences 入口行 / Colors 屏 Direction）。颜色由调用方按当前配色档传，不自己读主题。",
  cases: [
    { label: "size 14 · 18 · 24 (当前主题)", Demo: Sizes },
    { label: "palette × direction", Demo: Palettes },
  ],
});
