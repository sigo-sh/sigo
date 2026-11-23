import { useState } from "react";
import { Text } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { PillTabs } from "./PillTabs";

const SUB_VIEWS = [
  { value: "active", label: "Active (2)" },
  { value: "history", label: "History" },
  { value: "fills", label: "Fill History" },
] as const;

const RANGES = ["1H", "6H", "1D", "1W", "1M", "ALL"] as const;

const INTERVALS = [
  { value: "5m", label: "5m" },
  { value: "15m", label: "15m" },
  { value: "1h", label: "1H", accessibilityLabel: "1h" },
  { value: "4h", label: "4H", accessibilityLabel: "4h" },
  { value: "1d", label: "1D", accessibilityLabel: "1d" },
] as const;

function TabHug() {
  const [value, setValue] = useState<string>("active");
  return <PillTabs options={SUB_VIEWS} value={value} onChange={setValue} />;
}

function RadioFill() {
  const [value, setValue] = useState<string>("1D");
  return (
    <PillTabs options={RANGES} value={value} onChange={setValue} accessibilityRole="radio" fill />
  );
}

function MonoOverflow() {
  const [value, setValue] = useState<string>("15m");
  // 演示：点 More 在「落在二级选单里的 2H」与回到常驻档之间来回切。
  const inOverflow = value === "2h";
  return (
    <PillTabs
      options={INTERVALS}
      value={value}
      onChange={setValue}
      accessibilityRole="radio"
      size="md"
      mono
      scrollable
      overflow={{
        label: "More",
        accessibilityLabel: "More intervals",
        selected: inOverflow ? { value: "2h", label: "2H", accessibilityLabel: "2h" } : undefined,
        onPress: () => setValue(inOverflow ? "15m" : "2h"),
      }}
    />
  );
}

function LeadingDot() {
  const [value, setValue] = useState<string>("general");
  return (
    <PillTabs
      options={[
        {
          value: "general",
          label: "general",
          leading: <Text className="text-label text-text-3">#</Text>,
        },
        {
          value: "news",
          label: "news",
          dot: value !== "news",
          accessibilityLabel: "news · New messages",
        },
      ]}
      value={value}
      onChange={setValue}
      variant="solid"
      scrollable
    />
  );
}

export const story = defineStory({
  components: ["PillTabs"],
  summary:
    "胶囊 tab（填充式选中，无轨道底）：子视图切换用 tab 语义、参数档位（周期 / 时间框）用 radio 语义。有轨道底的分段走 Segmented，下划线导航走 LineTabs，买卖方向走 SideToggle，多选筛选走 Chip。",
  cases: [
    { label: "tab · sm · hug", Demo: TabHug },
    { label: "radio · sm · fill", Demo: RadioFill },
    { label: "radio · md · mono · scrollable · overflow", Demo: MonoOverflow },
    { label: "tab · solid · leading glyph · unread dot", Demo: LeadingDot },
  ],
});
