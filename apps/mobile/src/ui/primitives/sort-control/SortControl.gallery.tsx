import { useState } from "react";
import { Text, View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { SortControl } from "./SortControl";
import type { SortDirection } from "./sortDirection";

const KEYS = ["PNL (30D)", "ROI (30D)", "Account Value", "Volume"] as const;

function Interactive() {
  const [index, setIndex] = useState(0);
  const [direction, setDirection] = useState<SortDirection>("desc");
  return (
    <View className="flex-row items-center gap-2.5">
      <Text className="min-w-0 flex-1 text-label font-medium text-muted-foreground">
        Trader · Account Value
      </Text>
      <SortControl
        testID="gallery-sort"
        label={KEYS[index % KEYS.length] ?? KEYS[0]}
        direction={direction}
        onPressLabel={() => setIndex((current) => current + 1)}
        onToggleDirection={() => setDirection((current) => (current === "asc" ? "desc" : "asc"))}
      />
    </View>
  );
}

function Directions() {
  return (
    <View className="gap-3">
      <SortControl
        testID="gallery-sort-desc"
        label="TVL"
        direction="desc"
        onPressLabel={() => undefined}
        onToggleDirection={() => undefined}
      />
      <SortControl
        testID="gallery-sort-asc"
        label="APR"
        direction="asc"
        onPressLabel={() => undefined}
        onToggleDirection={() => undefined}
      />
    </View>
  );
}

export const story = defineStory({
  components: ["SortControl"],
  summary:
    "列表头右侧的「当前排序列名 + 升降箭头」：点名开 Sort by sheet 换列、点箭头翻向。排序键多、列头摆不下时用它；每列各自可点切换走 SortHeader，工具栏里与筛选下拉并排的排序入口走 DropButton。",
  cases: [
    { label: "interactive（点名轮换列 · 点箭头翻向）", Demo: Interactive },
    { label: "desc · asc", Demo: Directions },
  ],
});
