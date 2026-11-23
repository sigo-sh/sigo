import { Platform, Text, View } from "react-native";

import { supportsLiquidGlass } from "../../foundation/liquidGlass";
import { RAD } from "../../foundation/radius";
import { defineStory } from "../../gallery-kit/story";
import { GlassBackdrop } from "./GlassBackdrop";

// 玻璃要有东西可折射：底下垫一条强调色，胶囊 / 圆 / 圆角块横跨其上。
function Shapes() {
  if (!supportsLiquidGlass(Platform)) {
    return <Text className="text-label text-muted-foreground">Liquid Glass needs iOS 26+</Text>;
  }
  return (
    <View className="justify-center">
      <View className="absolute inset-x-0 h-[24px] bg-info" />
      <View className="flex-row items-center gap-[12px]">
        <View className="h-[48px] w-[140px] rounded-full">
          <GlassBackdrop shape="capsule" />
        </View>
        <View className="h-[40px] w-[40px] rounded-full">
          <GlassBackdrop shape="circle" />
        </View>
        <View className="h-[64px] w-[96px] rounded-card">
          <GlassBackdrop shape={{ cornerRadius: RAD.card }} />
        </View>
      </View>
    </View>
  );
}

export const story = defineStory({
  components: ["GlassBackdrop"],
  summary:
    "Liquid Glass 背板（iOS 26+），垫在控件与导航层底下；内容层不上玻璃、不叠玻璃，iOS < 26 / Android 由调用方退回 bg-float。",
  cases: [{ label: "capsule · circle · fixed corner", Demo: Shapes }],
});
