import { useState } from "react";
import { View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Toggle } from "../../primitives/toggle/Toggle";
import { SettingsRow } from "./SettingsRow";

function Shapes() {
  return (
    <View className="overflow-hidden rounded-md bg-fill-2">
      <SettingsRow label="Label only" last={false} />
      <SettingsRow label="With value" value="English" last={false} />
      <SettingsRow label="Navigates" chevron onPress={() => undefined} last={false} />
      <SettingsRow label="At risk" dot value="Not backed up" trailingDot chevron last={false} />
      <SettingsRow
        label="With sub"
        sub="一行说明文字"
        chevron
        onPress={() => undefined}
        last={false}
      />
      <SettingsRow
        label="With control"
        control={<Toggle on accessibilityLabel="With control" onChange={() => undefined} />}
      />
    </View>
  );
}

const REPEAT_OPTIONS = [
  { value: "daily", label: "Every day" },
  { value: "weekdays", label: "Weekdays" },
  { value: "weekly", label: "Every week" },
] as const;

function MenuAndDestructive() {
  const [repeat, setRepeat] = useState<(typeof REPEAT_OPTIONS)[number]["value"]>("daily");
  return (
    <View className="gap-4">
      <View className="overflow-hidden rounded-md bg-fill-2">
        <SettingsRow
          label="Repeat"
          menu={{
            title: "Repeat",
            options: REPEAT_OPTIONS,
            value: repeat,
            onSelect: setRepeat,
            testID: "gallery-settings-row-menu",
          }}
        />
      </View>
      <View className="overflow-hidden rounded-md bg-fill-2">
        <SettingsRow label="Delete routine" destructive onPress={() => undefined} />
      </View>
    </View>
  );
}

export const story = defineStory({
  components: ["SettingsRow"],
  summary:
    "设置列表的一行：标签 + 可选说明 + 右侧值 / 箭头 / pull-down 菜单 / 控件；destructive = 红字破坏性操作行（调用方先弹确认）。放进 SettingsGroup 自动处理分隔线；键值摘要改用 Row。",
  cases: [
    { label: "shapes", Demo: Shapes },
    { label: "menu + destructive", Demo: MenuAndDestructive },
  ],
});
