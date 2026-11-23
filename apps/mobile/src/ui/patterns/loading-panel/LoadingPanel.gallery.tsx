import { View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { LoadingPanel } from "./LoadingPanel";

function SpinnerOnly() {
  return <LoadingPanel testID="gallery-loading" />;
}

function WithLabel() {
  return <LoadingPanel testID="gallery-loading-label" label="Preparing wallet…" />;
}

function Fill() {
  return (
    <View className="h-[240px]">
      <LoadingPanel testID="gallery-loading-fill" fill />
    </View>
  );
}

export const story = defineStory({
  components: ["LoadingPanel"],
  summary:
    "版式未定时的居中加载（转圈 + 可选一句说明）：sheet 表单就绪前、全屏读中；fill 撑满给整屏级。版式确定用 Skeleton / SkeletonList，只有文字的加载用 StatePanel，按钮内在途给 Button 传 loading。",
  cases: [
    { label: "spinner only", Demo: SpinnerOnly },
    { label: "with label", Demo: WithLabel },
    { label: "fill", Demo: Fill },
  ],
});
