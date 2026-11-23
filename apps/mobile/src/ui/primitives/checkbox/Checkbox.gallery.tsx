import { View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Checkbox } from "./Checkbox";

function States() {
  return (
    <View className="flex-row items-center gap-4">
      <Checkbox checked={false} />
      <Checkbox checked />
      <Checkbox checked={false} size="sm" />
      <Checkbox checked size="sm" />
    </View>
  );
}

export const story = defineStory({
  components: ["Checkbox"],
  summary: "勾选方框（纯视觉，md / sm），点按与 a11y 由所在行负责。开关型设置改用 Toggle。",
  cases: [{ label: "unchecked · checked · md · sm", Demo: States }],
});
