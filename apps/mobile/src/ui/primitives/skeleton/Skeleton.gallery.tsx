import { View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Skeleton, SkeletonBlocks } from "./Skeleton";

function Tones() {
  return (
    <View className="gap-2">
      <Skeleton className="h-4 w-40 rounded-xs" />
      <Skeleton className="h-4 w-40 rounded-xs" />
      <Skeleton className="h-4 w-40 rounded-xs" animated={false} />
    </View>
  );
}

function MatchText() {
  return <Skeleton className="w-32 rounded-xs" matchText="text-title font-semibold" />;
}

function Blocks() {
  return (
    <SkeletonBlocks className="gap-2">
      <Skeleton className="h-4 w-48 rounded-xs" />
      <Skeleton className="h-4 w-32 rounded-xs" />
      <Skeleton className="h-10 w-full rounded-md" />
    </SkeletonBlocks>
  );
}

export const story = defineStory({
  components: ["Skeleton", "SkeletonBlocks"],
  summary:
    "骨架色块：只在就绪态版式确定的面用，照就绪态逐块排；版式不确定留转圈。整块加载用 SkeletonBlocks 统一脉冲。",
  cases: [
    { label: "surface · well · static", Demo: Tones },
    { label: "matchText", Demo: MatchText },
    { label: "SkeletonBlocks", Demo: Blocks },
  ],
});
