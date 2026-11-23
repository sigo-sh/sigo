import { useState } from "react";
import { Text, View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { LoadMoreButton } from "./LoadMoreButton";

const TOTAL = 45;
const PAGE = 20;

function Paging() {
  const [shown, setShown] = useState(PAGE);
  return (
    <View>
      <Text className="text-label text-muted-foreground">
        Showing {shown} / {TOTAL}
      </Text>
      <LoadMoreButton
        remaining={TOTAL - shown}
        onPress={() => setShown((count) => Math.min(TOTAL, count + PAGE))}
      />
    </View>
  );
}

export const story = defineStory({
  components: ["LoadMoreButton"],
  summary:
    "列表底「Load more · 剩余 N 条」：分页由用户点按触发（排行榜 / Vaults / 历史）。剩余 ≤ 0 自动不渲染；别再做触底自动加载。",
  cases: [{ label: "paging (点到底即消失)", Demo: Paging }],
});
