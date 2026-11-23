import { Text } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Inset } from "./Inset";

function Default() {
  return (
    <Inset>
      <Text className="text-body text-foreground">Inset 内容</Text>
    </Inset>
  );
}

export const story = defineStory({
  components: ["Inset"],
  summary: "卡片内的凹陷底块（次一级分组 / 数值井）。外层容器用 Card。",
  cases: [{ label: "default", Demo: Default }],
});
