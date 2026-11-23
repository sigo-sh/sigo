import { Platform, Text, View } from "react-native";

import { supportsLiquidGlass } from "../../foundation/liquidGlass";
import { defineStory } from "../../gallery-kit/story";
import { GlassIconButton } from "./GlassIconButton";

function Variants() {
  if (!supportsLiquidGlass(Platform)) {
    return <Text className="text-label text-muted-foreground">Liquid Glass needs iOS 26+</Text>;
  }
  return (
    <View className="flex-row items-center gap-[12px]">
      <GlassIconButton symbol="chevron.backward" accessibilityLabel="Back" />
      <GlassIconButton symbol="xmark" accessibilityLabel="Cancel" />
      <GlassIconButton symbol="checkmark" accessibilityLabel="Done" variant="prominent" />
      <GlassIconButton symbol="checkmark" accessibilityLabel="Done" variant="prominent" disabled />
    </View>
  );
}

export const story = defineStory({
  components: ["GlassIconButton"],
  summary:
    "iOS 26+ 系统字形玻璃圆按钮（SF Symbol；glass / prominent），只用于控件与导航层。调用方先判 supportsLiquidGlass，iOS < 26 / Android 走 JS 件（BackButton / SheetHeader 已内置该分支，优先用它们）。",
  cases: [{ label: "glass · prominent · disabled", Demo: Variants }],
});
