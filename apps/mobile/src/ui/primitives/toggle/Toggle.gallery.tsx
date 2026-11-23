import { useState } from "react";
import { View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Toggle } from "./Toggle";

function Interactive() {
  const [on, setOn] = useState(true);
  return <Toggle on={on} onChange={setOn} accessibilityLabel="Interactive toggle" />;
}

function States() {
  return (
    <View className="flex-row items-center gap-4">
      <Toggle on={false} onChange={() => undefined} accessibilityLabel="Off" />
      <Toggle on onChange={() => undefined} accessibilityLabel="On" />
      <Toggle on={false} onChange={() => undefined} accessibilityLabel="Off disabled" disabled />
      <Toggle on onChange={() => undefined} accessibilityLabel="On disabled" disabled />
    </View>
  );
}

export const story = defineStory({
  components: ["Toggle"],
  summary:
    "开关（即时生效的布尔设置），无可见文字故 accessibilityLabel 必填。多选勾选用 Checkbox。",
  cases: [
    { label: "interactive", Demo: Interactive },
    { label: "off · on · disabled", Demo: States },
  ],
});
