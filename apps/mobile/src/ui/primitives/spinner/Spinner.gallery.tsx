import { Text, View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Spinner } from "./Spinner";

const TONES = ["accent", "neutral"] as const;

function CanvasTones() {
  return (
    <View className="flex-row gap-6">
      {TONES.map((tone) => (
        <View key={tone} className="items-center gap-2">
          <Spinner tone={tone} />
          <Text className="text-caption text-muted-foreground">{tone}</Text>
        </View>
      ))}
    </View>
  );
}

export const story = defineStory({
  components: ["Spinner"],
  summary:
    "转圈：页 / 区块 / sheet 的加载态用默认 accent，次要在途提示用 neutral。按钮里要转圈别放 Spinner，给 Button / HoldButton 传 loading（按钮内转圈色见 Button 的 loading 一格）；版式确定的就绪态优先用 Skeleton。",
  cases: [{ label: "tone · accent · neutral", Demo: CanvasTones }],
});
