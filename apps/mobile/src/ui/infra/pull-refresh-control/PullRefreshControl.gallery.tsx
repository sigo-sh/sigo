import { useState } from "react";
import { ScrollView, Text, View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Row } from "../../primitives/row/Row";
import { PullRefreshControl } from "./PullRefreshControl";

/** 演示用的假请求：`refreshing` 由它的在途状态驱动（真屏接 query 的 isRefetching）。 */
function fakeFetch(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 1200));
}

function PullToRefresh() {
  const [refreshing, setRefreshing] = useState(false);
  const [count, setCount] = useState(0);
  const onRefresh = () => {
    setRefreshing(true);
    void fakeFetch().then(() => {
      setCount((value) => value + 1);
      setRefreshing(false);
    });
  };
  return (
    <View className="h-[200px]">
      <ScrollView
        refreshControl={<PullRefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        <Text className="pb-2 text-label text-muted-foreground">
          Pull down · refreshed {count} time(s)
        </Text>
        {Array.from({ length: 8 }, (_, index) => (
          <Row key={index} label={`Row ${index + 1}`} value="—" />
        ))}
      </ScrollView>
    </View>
  );
}

export const story = defineStory({
  components: ["PullRefreshControl"],
  summary:
    "主题化下拉刷新：经 ScrollView / FlashList 的 refreshControl 传入，refreshing 必须由真实请求的 isRefetching 驱动。WS 推送屏与 sheet 内列表不给（与下拉关 sheet 冲突）。",
  cases: [{ label: "pull to refresh", Demo: PullToRefresh }],
});
