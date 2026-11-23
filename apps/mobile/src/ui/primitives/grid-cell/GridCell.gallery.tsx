import { Text, View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { defineStory } from "../../gallery-kit/story";
import { Icon } from "../icon/Icon";
import { GridCell } from "./GridCell";

const noop = () => undefined;

function Tones() {
  return (
    <View className="flex-row flex-wrap">
      <GridCell label="Size" value="0.0120 BTC" tone="long" />
      <GridCell label="Position Value" value="$1,234.56" />
      <GridCell label="Liq. Price" value="$58,210" tone="short" align="right" />
      <GridCell label="Funding" value="-$0.42" tone="short" />
      <GridCell label="Funding" value="+$0.18" tone="long" />
      <GridCell label="Trigger Conditions" value="N/A" tone="neutral" align="right" />
    </View>
  );
}

function Interactive() {
  const colors = useThemeColors();
  return (
    <View className="flex-row flex-wrap">
      <GridCell
        label="Size"
        labelTrailing={<Icon name="swap-horizontal" size={11} color={colors.mutedForeground} />}
        value="0.0120 BTC"
        onPress={noop}
        accessibilityLabel="Toggle size unit"
      />
      <GridCell
        label="Margin"
        labelTrailing={<Icon name="add-circle" size={13} color={colors.mutedForeground} />}
        value="$61.73"
        onPress={noop}
        accessibilityLabel="Adjust margin"
      />
      <GridCell
        label="Filled"
        value="0 / 0.01"
        trailing={<Text className="text-label font-semibold text-primary">View</Text>}
        align="right"
      />
    </View>
  );
}

function ValueNode() {
  return (
    <View className="flex-row flex-wrap">
      <GridCell
        label="TP/SL"
        valueNode={
          <Text className="text-label font-mono-semibold">
            <Text className="text-long">$72,000</Text>
            <Text className="text-text-3"> / </Text>
            <Text className="text-short">$60,000</Text>
          </Text>
        }
      />
    </View>
  );
}

export const story = defineStory({
  components: ["GridCell"],
  summary:
    "卡片内 3 列数值网格的一格（标签在上、等宽数值在下，第 3 列 align=right）。值着色走 tone：long / short 表方向与带符号数，neutral 表 N/A / 零值这类占位值。整格可点时传 onPress；非网格的键值行用 Row。",
  cases: [
    { label: "tone · align", Demo: Tones },
    { label: "onPress · trailing", Demo: Interactive },
    { label: "valueNode", Demo: ValueNode },
  ],
});
