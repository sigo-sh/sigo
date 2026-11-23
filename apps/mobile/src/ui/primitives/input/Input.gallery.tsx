import { useState } from "react";
import { View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Input } from "./Input";

function Default() {
  const [value, setValue] = useState("");
  return (
    <View className="rounded-md bg-fill-2 px-3 py-2">
      <Input
        value={value}
        onChangeText={setValue}
        placeholder="Type here"
        accessibilityLabel="Gallery input"
        className="text-body text-foreground"
      />
    </View>
  );
}

function Numeric() {
  const [value, setValue] = useState("0.25");
  return (
    <View className="rounded-md bg-fill-2 px-3 py-2">
      <Input
        value={value}
        onChangeText={setValue}
        keyboardType="decimal-pad"
        accessibilityLabel="Gallery numeric input"
        className="font-mono text-body text-foreground"
      />
    </View>
  );
}

export const story = defineStory({
  components: ["Input"],
  summary:
    "输入本体（无外框，sheet 内外自动切宿主）。要外框 + 浮动 label 用 Field，搜索用 SearchField；全仓不留裸 TextInput。",
  cases: [
    { label: "text", Demo: Default },
    { label: "decimal-pad", Demo: Numeric },
  ],
});
