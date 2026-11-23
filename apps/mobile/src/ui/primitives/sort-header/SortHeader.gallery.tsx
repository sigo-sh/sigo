import { useState } from "react";
import { View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import type { SortDirection } from "../sort-control/sortDirection";
import { SortHeader } from "./SortHeader";

type Column = "asset" | "apy" | "supplied";

function Interactive() {
  const [ordering, setOrdering] = useState<{ key: Column; direction: SortDirection }>({
    key: "apy",
    direction: "desc",
  });
  // 演示用规则：同列翻转、换列从升序起（同 Earn 储备表）。
  const press = (key: Column) =>
    setOrdering((current) => ({
      key,
      direction: current.key === key && current.direction === "asc" ? "desc" : "asc",
    }));
  const directionOf = (key: Column) => (ordering.key === key ? ordering.direction : null);
  return (
    <View className="flex-row items-center">
      <SortHeader
        testID="gallery-head-asset"
        label="Asset"
        direction={directionOf("asset")}
        onPress={() => press("asset")}
        className="flex-1"
      />
      <SortHeader
        testID="gallery-head-apy"
        label="APY"
        direction={directionOf("apy")}
        onPress={() => press("apy")}
        align="end"
        className="w-16"
      />
      <SortHeader
        testID="gallery-head-supplied"
        label="Your Supplied"
        direction={directionOf("supplied")}
        onPress={() => press("supplied")}
        align="end"
        className="w-[118px]"
      />
    </View>
  );
}

function States() {
  return (
    <View className="gap-3">
      {(["sm", "xs"] as const).map((size) => (
        <View key={size} className="flex-row items-center gap-4">
          <SortHeader
            testID={`gallery-head-${size}-idle`}
            size={size}
            label="Vol"
            direction={null}
            onPress={() => undefined}
          />
          <SortHeader
            testID={`gallery-head-${size}-desc`}
            size={size}
            label="24h"
            direction="desc"
            onPress={() => undefined}
          />
          <SortHeader
            testID={`gallery-head-${size}-asc`}
            size={size}
            label="24h"
            direction="asc"
            onPress={() => undefined}
          />
        </View>
      ))}
    </View>
  );
}

export const story = defineStory({
  components: ["SortHeader"],
  summary:
    "可排序列头一格（列名 + 排序指示，整格可点）：当前列提亮并画升降箭头，其余可排序列弱化并画双向箭头。表头逐列切换排序时用它；只作列名的列用普通 Text，靠 sheet 换列的走 SortControl。",
  cases: [
    { label: "interactive（Earn 三列：同列翻转 · 换列从升序起）", Demo: Interactive },
    { label: "sm / xs · idle / desc / asc", Demo: States },
  ],
});
