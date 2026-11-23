import { useState } from "react";
import { Text, View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Row } from "../../primitives/row/Row";
import { SwipeTabs, type SwipeTabSpec } from "./SwipeTabs";

type Tab = "positions" | "orders" | "empty";

function Rows({ count }: { count: number }) {
  return (
    <View className="pt-2">
      {Array.from({ length: count }, (_, index) => (
        <Row key={index} label={`Row ${index + 1}`} value={`${(index + 1) * 10}.00`} />
      ))}
    </View>
  );
}

const TABS: readonly SwipeTabSpec<Tab>[] = [
  { value: "positions", label: "Positions (5)", render: () => <Rows count={5} /> },
  {
    value: "orders",
    label: "Orders (2)",
    right: <Text className="text-label text-primary">Cancel all</Text>,
    render: () => <Rows count={2} />,
  },
  {
    value: "empty",
    label: "Empty",
    render: () => (
      <Text className="py-6 text-center text-body text-muted-foreground">Nothing here</Text>
    ),
  },
];

function AutoHeight() {
  const [value, setValue] = useState<Tab>("positions");
  return <SwipeTabs tabs={TABS} value={value} onChange={setValue} showBorder />;
}

export const story = defineStory({
  components: ["SwipeTabs"],
  summary:
    "LineTabs 头 + 横滑页身，页高跟当前页内容走（持仓 / 挂单这类并列面板）。左右滑或点 tab 都能切。页内是虚拟化长列表、要填满父高时用 SwipePager。",
  cases: [{ label: "auto height (三页高度不同)", Demo: AutoHeight }],
});
