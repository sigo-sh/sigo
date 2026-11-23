import { Text, View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Card } from "../../primitives/card/Card";
import { Screen } from "./Screen";

function Sample({ surface }: { readonly surface: "plain" | "grouped" }) {
  return (
    <View className="h-[180px] overflow-hidden rounded-card">
      <Screen surface={surface} className="gap-3 p-4">
        <Text className="text-label text-muted-foreground">{surface}</Text>
        <Card pad="md">
          <Text className="text-body text-foreground">Card</Text>
        </Card>
        <View className="rounded-md bg-fill-2 px-3 py-2.5">
          <Text className="text-body text-muted-foreground">fill-2</Text>
        </View>
      </Screen>
    </View>
  );
}

function Plain() {
  return <Sample surface="plain" />;
}

function Grouped() {
  return <Sample surface="grouped" />;
}

export const story = defineStory({
  components: ["Screen"],
  summary:
    "屏的根容器：声明屏型并下发作用域。plain = 白底、卡片取灰面板（交易 / 行情 / 列表）；grouped = 灰底白卡（设置 / 账户 / 表单）。屏组件一律用它做根，不再自写 bg-background。",
  cases: [
    { label: "plain", Demo: Plain },
    { label: "grouped", Demo: Grouped },
  ],
});
