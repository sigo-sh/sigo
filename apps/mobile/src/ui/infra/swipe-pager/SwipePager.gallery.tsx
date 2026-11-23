import { useRef, useState } from "react";
import { View } from "react-native";
import type PagerView from "react-native-pager-view";

import { defineStory } from "../../gallery-kit/story";
import { LineTabs } from "../../primitives/line-tabs/LineTabs";
import { Row } from "../../primitives/row/Row";
import { FlashList } from "../flash-list/FlashList";
import { SwipePager } from "./SwipePager";
import { useSwipeTabsPager } from "./useSwipeTabsPager";

const VALUES = ["all", "crypto", "stocks"] as const;
type Value = (typeof VALUES)[number];

function Page({ value }: { value: Value }) {
  const items = Array.from({ length: 60 }, (_, index) => `${value} · ${index + 1}`);
  return (
    <FlashList
      data={items}
      keyExtractor={(item) => item}
      renderItem={({ item }) => <Row label={item} value="—" />}
    />
  );
}

function FillParent() {
  const [value, setValue] = useState<Value>("all");
  const pagerRef = useRef<PagerView>(null);
  const binding = useSwipeTabsPager(VALUES, value, setValue, pagerRef);
  return (
    <View className="h-[300px]">
      <LineTabs options={VALUES} value={value} onChange={setValue} position={binding.position} />
      <SwipePager
        values={VALUES}
        binding={binding}
        pagerRef={pagerRef}
        renderPage={(page) => <Page value={page} />}
      />
    </View>
  );
}

export const story = defineStory({
  components: ["SwipePager"],
  summary:
    "填满父高的横滑页身（不画 tab 头）：页内是虚拟化长列表时用（市场选择器）。调用方自己接 useSwipeTabsPager + 指示条；内容自撑高的并列面板用 SwipeTabs。",
  cases: [{ label: "LineTabs + 3 pages of FlashList · h 300", Demo: FillParent }],
});
