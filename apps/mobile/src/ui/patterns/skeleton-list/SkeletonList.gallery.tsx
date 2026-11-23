import { View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Skeleton } from "../../primitives/skeleton/Skeleton";
import { SkeletonList } from "./SkeletonList";

function Uniform() {
  return (
    <SkeletonList
      accessibilityLabel="Loading…"
      count={4}
      className="gap-3"
      itemClassName="h-[58px] w-full rounded-card"
    />
  );
}

function Rows() {
  return (
    <SkeletonList
      accessibilityLabel="Loading…"
      count={4}
      renderItem={({ first }) => (
        <View
          className={`flex-row items-center gap-2.5 py-3 ${first ? "" : "border-t border-hair"}`}
        >
          <Skeleton className="h-7 w-7 rounded-full" />
          <View className="min-w-0 flex-1 gap-1">
            <Skeleton className="w-20 rounded-xs" matchText="text-body" />
            <Skeleton className="w-14 rounded-xs" matchText="text-label" />
          </View>
          <Skeleton className="w-16 rounded-xs" matchText="text-body" />
        </View>
      )}
    />
  );
}

function WithHeader() {
  return (
    <SkeletonList
      accessibilityLabel="Loading…"
      count={3}
      className="gap-3"
      header={
        <>
          <Skeleton className="h-11 w-full rounded-lg" />
          <Skeleton className="h-9 w-1/2 rounded-sm" />
        </>
      }
      itemClassName="h-[58px] w-full rounded-card"
    />
  );
}

export const story = defineStory({
  components: ["SkeletonList"],
  summary:
    "列表骨架：进度条外壳 + 统一脉冲 + N 个槽位。同形卡片行传 itemClassName，结构化行用 renderItem 照就绪行逐块排；版式不确定就留 Spinner。别再自己写 Array.from 循环骨架。",
  cases: [
    { label: "itemClassName（同形卡片）", Demo: Uniform },
    { label: "renderItem（结构化行）", Demo: Rows },
    { label: "header（搜索 / 筛选位同脉冲）", Demo: WithHeader },
  ],
});
