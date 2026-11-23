import { View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Row } from "../../primitives/row/Row";
import { FlashList } from "./FlashList";

const ITEMS = Array.from({ length: 200 }, (_, index) => ({
  id: `row-${index}`,
  label: `Row ${index + 1}`,
  value: `${index + 1}.00`,
}));

function Virtualized() {
  // 虚拟化列表必须有确定高度（父容器给死），否则退化成全量渲染。
  return (
    <View className="h-[240px]">
      <FlashList
        data={ITEMS}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => <Row label={item.label} value={item.value} />}
        contentContainerClassName="pb-2"
      />
    </View>
  );
}

export const story = defineStory({
  components: ["FlashList"],
  summary:
    "虚拟化列表单门（FlashList v2 + className 映射）：任何会变长的列表都用它，别 import @shopify/flash-list 或裸 RN 列表。父容器要给确定高度；原生 sheet 内长列表用 SheetFlashList（配 large 档）。",
  cases: [{ label: "200 rows · h 240", Demo: Virtualized }],
});
