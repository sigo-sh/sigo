import { Text, View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import {
  COLOR_PREFERENCES,
  resolveFillTones,
} from "../../../platform/trade-settings/galleryFixtures";
import { defineStory } from "../../gallery-kit/story";
import { CandlePreview } from "./CandlePreview";

function Default() {
  const colors = useThemeColors();
  return <CandlePreview up={colors.long} down={colors.short} width={132} height={92} />;
}

function Compact() {
  const colors = useThemeColors();
  return <CandlePreview up={colors.long} down={colors.short} width={88} height={38} count={9} />;
}

function Palettes() {
  return (
    <View className="gap-3">
      {COLOR_PREFERENCES.map((preference) => {
        const fill = resolveFillTones(preference, "cool");
        return (
          <View key={preference} className="flex-row items-center gap-3">
            <CandlePreview up={fill.long} down={fill.short} width={88} height={38} count={9} />
            <Text className="text-label text-muted-foreground">{preference}</Text>
          </View>
        );
      })}
    </View>
  );
}

export const story = defineStory({
  components: ["CandlePreview"],
  summary:
    "配色预览蜡烛图：固定示例数据，只回答「这套涨跌配色长什么样」（Colors 屏）。真实行情图表不要用它。",
  cases: [
    { label: "132×92 (预览卡)", Demo: Default },
    { label: "88×38 · count 9 (选项行)", Demo: Compact },
    { label: "palettes", Demo: Palettes },
  ],
});
