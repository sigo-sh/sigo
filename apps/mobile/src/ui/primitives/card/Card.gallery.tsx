import { useState } from "react";
import { Text, View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Card } from "./Card";

function Default() {
  return (
    <Card>
      <Text className="text-body text-foreground">Card body</Text>
    </Card>
  );
}

const PADDINGS = [
  ["none", "0（行列表自带内边距：Row inset / SettingsGroup）"],
  ["sm", "12"],
  ["md", "14"],
  ["lg", "16（默认）"],
  ["xl", "20"],
  ["row", "横 14 / 纵 12（整卡即一行：账户行 / 选项卡）"],
] as const;

function Padding() {
  return (
    <View className="gap-2">
      {PADDINGS.map(([pad, note]) => (
        <Card key={pad} pad={pad}>
          <Text className="text-body text-foreground">{`pad ${pad} · ${note}`}</Text>
        </Card>
      ))}
    </View>
  );
}

function Radius() {
  return (
    <View className="gap-2">
      {(["md", "card", "grouped", "sheet"] as const).map((radius) => (
        <Card key={radius} radius={radius}>
          <Text className="text-body text-foreground">radius {radius}</Text>
        </Card>
      ))}
    </View>
  );
}

function Tappable() {
  const [selected, setSelected] = useState("a");
  return (
    <View className="gap-2">
      {(["a", "b"] as const).map((id) => (
        <Card
          key={id}
          onPress={() => setSelected(id)}
          selected={selected === id}
          accessibilityRole="radio"
          accessibilityState={{ selected: selected === id }}
        >
          <Text className="text-body text-foreground">{`Option ${id.toUpperCase()}（点选，选中抬 fill）`}</Text>
        </Card>
      ))}
      <Card onPress={() => undefined} disabled>
        <Text className="text-body text-foreground">disabled（降透明度）</Text>
      </Card>
      <Card onPress={() => undefined} loading>
        <Text className="text-body text-foreground">
          loading（按不动、不降透明度，转圈由内容放）
        </Text>
      </Card>
    </View>
  );
}

export const story = defineStory({
  components: ["Card"],
  summary:
    "带底色与圆角的内容容器；整卡可点传 onPress，选中态传 selected。一组设置行用 SettingsGroup（内含 Card），别再拿裸 View / Pressable 拼 `rounded-card bg-card`。",
  cases: [
    { label: "default", Demo: Default },
    { label: "pad", Demo: Padding },
    { label: "radius", Demo: Radius },
    { label: "onPress · selected · disabled · loading", Demo: Tappable },
  ],
});
