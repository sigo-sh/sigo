import { ScrollView, Text, View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { ContentScrollAnchor } from "./ContentScrollAnchor";

function Anchored() {
  return (
    <View className="h-[180px] overflow-hidden rounded-card bg-fill-2">
      <ContentScrollAnchor>
        <ScrollView contentInsetAdjustmentBehavior="automatic">
          {Array.from({ length: 12 }, (_, i) => (
            <Text key={i} className="px-4 py-2.5 text-body text-foreground">
              {`Row ${i + 1}`}
            </Text>
          ))}
        </ScrollView>
      </ContentScrollAnchor>
    </View>
  );
}

export const story = defineStory({
  components: ["ContentScrollAnchor"],
  summary:
    "屏的主滚动容器锚：直接包住 ScrollView / FlashList / FormScrollView，把它登记给原生导航栏（iOS），原生大标题才随滚动折叠。开 `Header large` 的屏必须用；滚动容器换代时每一代各包一只。外观上不可见，Android 原样渲染。",
  cases: [{ label: "anchored list", Demo: Anchored }],
});
