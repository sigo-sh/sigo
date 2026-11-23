import { View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { DropButton } from "./DropButton";

function Default() {
  return (
    <View className="flex-row gap-2">
      <DropButton
        label="TVL"
        onPress={() => undefined}
        testID="gallery-drop"
        accessibilityLabel="Sort by"
      />
      <DropButton
        label="All vaults"
        onPress={() => undefined}
        testID="gallery-drop-grow"
        accessibilityLabel="Filter"
        grow
      />
    </View>
  );
}

/** 不给 onPress = 纯视觉，作 Menu 的触发件。 */
function Visual() {
  return <DropButton label="Funding rate" />;
}

export const story = defineStory({
  components: ["DropButton"],
  summary:
    "下拉触发钮（文案 + ⌄，点开 ChoiceSheet；不给 onPress 即纯视觉，套进 Menu 作触发件）。列表的筛选 / 排序入口用它，别再手搓。",
  cases: [
    { label: "default · grow", Demo: Default },
    { label: "visual (menu trigger)", Demo: Visual },
  ],
});
