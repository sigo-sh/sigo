import { useState } from "react";
import { View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { defineStory } from "../../gallery-kit/story";
import { Checkbox } from "../checkbox/Checkbox";
import { Icon } from "../icon/Icon";
import { Chip } from "./Chip";

const FILTERS = ["All", "Crypto", "Stocks", "FX"];

function Selectable() {
  const [value, setValue] = useState("All");
  return (
    <View className="flex-row flex-wrap gap-2">
      {FILTERS.map((filter) => (
        <Chip key={filter} on={value === filter} onPress={() => setValue(filter)}>
          {filter}
        </Chip>
      ))}
    </View>
  );
}

function Variants() {
  const colors = useThemeColors();
  return (
    <View className="flex-row flex-wrap gap-2">
      <Chip media={<Icon name="star" size={12} color={colors.warning} />}>Media</Chip>
      <Chip fill>Fill</Chip>
      <Chip disabled>Disabled</Chip>
    </View>
  );
}

function Slots() {
  const [aggregate, setAggregate] = useState(false);
  return (
    <View className="flex-row flex-wrap gap-2">
      <Chip rightIcon="chevron-down" accessibilityLabel="Type" accessibilityValue={{ text: "All" }}>
        All
      </Chip>
      <Chip
        on
        rightIcon="chevron-down"
        accessibilityLabel="Side"
        accessibilityValue={{ text: "Buy" }}
      >
        Buy
      </Chip>
      <Chip
        role="checkbox"
        on={aggregate}
        onPress={() => setAggregate(!aggregate)}
        media={<Checkbox checked={aggregate} />}
      >
        Aggregate
      </Chip>
      <Chip leftIcon="close">Clear filters</Chip>
    </View>
  );
}

function Suggestions() {
  return (
    <View className="items-start gap-2">
      <Chip variant="suggestion">How are my positions doing?</Chip>
      <Chip variant="suggestion">What moved overnight?</Chip>
    </View>
  );
}

export const story = defineStory({
  components: ["Chip"],
  summary:
    "筛选胶囊（列表子类 / 快捷筛选 / 开选项 sheet 的下拉筛选）。下拉筛选 = rightIcon chevron-down + accessibilityLabel 轴名 + accessibilityValue 当前值；勾选型开关 role=checkbox。variant=suggestion = 聊天空态的起手提示（卡面整圆大胶囊，点按即发送）。32 高的独立下拉钮用 DropButton，参数互斥切换用 Segmented。",
  cases: [
    { label: "on / off", Demo: Selectable },
    { label: "media · fill · disabled", Demo: Variants },
    { label: "rightIcon · leftIcon · checkbox", Demo: Slots },
    { label: "variant=suggestion", Demo: Suggestions },
  ],
});
