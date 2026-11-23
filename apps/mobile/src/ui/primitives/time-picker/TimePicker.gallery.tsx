import { useState } from "react";
import { Text, View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { TimePicker } from "./TimePicker";

function FormRow() {
  const [value, setValue] = useState(() => new Date(2026, 0, 1, 9, 30));
  return (
    <View className="flex-row items-center justify-between">
      <Text className="text-body text-foreground">Run at</Text>
      <TimePicker
        value={value}
        onChange={setValue}
        accessibilityLabel="Run at"
        testID="gallery-time-picker"
        minuteInterval={15}
      />
    </View>
  );
}

export const story = defineStory({
  components: ["TimePicker"],
  summary:
    "紧凑时间选择器（iOS compact UIDatePicker，Android 胶囊 + 系统时间对话框）。表单行内选时分用它；要选日期另说。",
  cases: [{ label: "form row · 15 min step", Demo: FormRow }],
});
